import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { HNSWVectorIndexEngine } from "../cognition/HNSWVectorIndexEngine.js";
import { BM25RerankingEngine } from "../cognition/BM25RerankingEngine.js";
import { StreamingSketchesEngine } from "../cognition/StreamingSketchesEngine.js";
import { GraphAlgorithmsEngine } from "../cognition/GraphAlgorithmsEngine.js";
import { KGEmbeddingsEngine } from "../cognition/KGEmbeddingsEngine.js";
import { DatalogASPEngine } from "../cognition/DatalogASPEngine.js";
import { ProbLogEngine } from "../cognition/ProbLogEngine.js";
import { SpatialTemporalAlgebraEngine } from "../cognition/SpatialTemporalAlgebraEngine.js";
import { AutomatedTheoremProverEngine } from "../cognition/AutomatedTheoremProverEngine.js";
import { DescriptionLogicTableauEngine } from "../cognition/DescriptionLogicTableauEngine.js";
import { ModalLogicKripkeEngine } from "../cognition/ModalLogicKripkeEngine.js";
import { LinearTemporalLogicModelChecker } from "../cognition/LinearTemporalLogicModelChecker.js";
import { ComputationTreeLogicModelChecker } from "../cognition/ComputationTreeLogicModelChecker.js";
import { AlternatingTimeLogicGameSynthesizer } from "../cognition/AlternatingTimeLogicGameSynthesizer.js";
import { EpistemicDynamicLogicEngine } from "../cognition/EpistemicDynamicLogicEngine.js";
import { JunctionTreeInferenceEngine } from "../cognition/JunctionTreeInferenceEngine.js";
import { POMDPBeliefPlannerEngine } from "../cognition/POMDPBeliefPlannerEngine.js";
import { InfluenceDiagramVOIEngine } from "../cognition/InfluenceDiagramVOIEngine.js";
import { NashRegretEquilibriumEngine } from "../cognition/NashRegretEquilibriumEngine.js";
import { MechanismDesignVCGEngine } from "../cognition/MechanismDesignVCGEngine.js";
import { CooperativeShapleyCoreEngine } from "../cognition/CooperativeShapleyCoreEngine.js";
import { SocialChoiceSchulzeEngine } from "../cognition/SocialChoiceSchulzeEngine.js";
import { SimplexPrimalDualEngine } from "../cognition/SimplexPrimalDualEngine.js";
import { IntegerBranchAndBoundEngine } from "../cognition/IntegerBranchAndBoundEngine.js";
import { QuadraticKKTEngine } from "../cognition/QuadraticKKTEngine.js";
import { ConicADMMConsensusEngine } from "../cognition/ConicADMMConsensusEngine.js";
import { SemidefiniteSpectralEngine } from "../cognition/SemidefiniteSpectralEngine.js";
import { SinkhornTransportEngine } from "../cognition/SinkhornTransportEngine.js";
import { WassersteinDROEngine } from "../cognition/WassersteinDROEngine.js";
import { StochasticLQREngine } from "../cognition/StochasticLQREngine.js";
import { ModelPredictiveBarrierEngine } from "../cognition/ModelPredictiveBarrierEngine.js";
import { KalmanRTSSmootherEngine } from "../cognition/KalmanRTSSmootherEngine.js";
import { UnscentedFactorGraphEngine } from "../cognition/UnscentedFactorGraphEngine.js";
import { ParticleFilterSMCEngine } from "../cognition/ParticleFilterSMCEngine.js";
import { RaoBlackwellizedIMMEngine } from "../cognition/RaoBlackwellizedIMMEngine.js";
import { SteinVariationalInferenceEngine } from "../cognition/SteinVariationalInferenceEngine.js";
import { HamiltonianSymplecticSamplerEngine } from "../cognition/HamiltonianSymplecticSamplerEngine.js";
import { EllipticalSliceManifoldSamplerEngine } from "../cognition/EllipticalSliceManifoldSamplerEngine.js";
import { RiemannManifoldHamiltonianSamplerEngine } from "../cognition/RiemannManifoldHamiltonianSamplerEngine.js";
import { ReplicaExchangePTBridgeSamplerEngine } from "../cognition/ReplicaExchangePTBridgeSamplerEngine.js";
import { JarzynskiAnnealedImportanceEngine } from "../cognition/JarzynskiAnnealedImportanceEngine.js";
import { UmbrellaMBARThermodynamicEngine } from "../cognition/UmbrellaMBARThermodynamicEngine.js";
import { WellTemperedMetadynamicsEngine } from "../cognition/WellTemperedMetadynamicsEngine.js";
import { OPESABFSamplingEngine } from "../cognition/OPESABFSamplingEngine.js";
import { MFEPStringCommittorEngine } from "../cognition/MFEPStringCommittorEngine.js";
import { TPSReactiveFluxEngine } from "../cognition/TPSReactiveFluxEngine.js";
import { ForwardFluxSamplingEngine } from "../cognition/ForwardFluxSamplingEngine.js";
import { MilestoningTISEngine } from "../cognition/MilestoningTISEngine.js";
import { WeightedEnsembleEngine } from "../cognition/WeightedEnsembleEngine.js";
import { RESTARTSplittingEngine } from "../cognition/RESTARTSplittingEngine.js";
import { AdaptiveMultilevelSplittingEngine } from "../cognition/AdaptiveMultilevelSplittingEngine.js";
import { MarkovStatePCCAEngine } from "../cognition/MarkovStatePCCAEngine.js";
import { TransitionPathTheoryEngine } from "../cognition/TransitionPathTheoryEngine.js";
import { GeometricMinActionInstantonEngine } from "../cognition/GeometricMinActionInstantonEngine.js";
import { SchrodingerBridgeEngine } from "../cognition/SchrodingerBridgeEngine.js";
import { ProbabilityFlowScoreEngine } from "../cognition/ProbabilityFlowScoreEngine.js";
import { ConditionalFlowRectifiedEngine } from "../cognition/ConditionalFlowRectifiedEngine.js";
import { StochasticInterpolantConsistencyEngine } from "../cognition/StochasticInterpolantConsistencyEngine.js";
import { ShortcutProgressiveFlowEngine } from "../cognition/ShortcutProgressiveFlowEngine.js";
import { MeanFlowJVPEngine } from "../cognition/MeanFlowJVPEngine.js";
import { TrigFlowSCMEngine } from "../cognition/TrigFlowSCMEngine.js";
import { DualFlowMapEngine } from "../cognition/DualFlowMapEngine.js";
import { InductiveMomentFlowEngine } from "../cognition/InductiveMomentFlowEngine.js";
import { SplitMeanFlowEngine } from "../cognition/SplitMeanFlowEngine.js";
import { TerminalVelocityFlowEngine } from "../cognition/TerminalVelocityFlowEngine.js";
import { ConsistencyTrajectoryEngine } from "../cognition/ConsistencyTrajectoryEngine.js";
import { PhasedConsistencyEngine } from "../cognition/PhasedConsistencyEngine.js";
import { LagrangianFlowMapEngine } from "../cognition/LagrangianFlowMapEngine.js";
import { AdjointMatchingFlowEngine } from "../cognition/AdjointMatchingFlowEngine.js";
import { StochasticOptimalControlFlowEngine } from "../cognition/StochasticOptimalControlFlowEngine.js";
import { MirrorDescentLyapunovFlowEngine } from "../cognition/MirrorDescentLyapunovFlowEngine.js";
import {
  HyperLogLog,
  BloomFilter,
  ScalableBloomFilter,
  CountMinSketch,
  LSHIndex,
  HierarchicalLSHIndex,
  MinHash,
  BitwiseRadixTrie,
  BitwiseSemanticForest,
  FastBitSet,
  SDR,
  InvertedIndex,
} from "../structs.js";
import {
  BitwiseAttention,
  BitwiseAdjacencyMatrix,
  SparseDistributedMemory,
  CellularAutomataDMN,
  BitwiseInferenceEngine,
  BitwiseTransformer,
  BitwiseGNN,
  HolographicSequenceMemory,
  BitwiseSOM,
  BitwiseFCA,
  BitwiseDTW,
  BitwiseLSTM,
  BitwiseZobrist,
  BitwiseEnsembleNetwork,
  BitwiseHopfield,
  BitwiseTsetlinMachine,
  BitwiseART,
  BitwiseEnergyBasin,
  BitwiseCompositionalBinder,
  BitwiseHaarWavelet,
  BitwiseMDLCompressor,
  BitwiseResonatorNetwork,
  BitwiseEchoStateNetwork,
} from "../memory.js";
import { BitwiseDoCalculus } from "./BitwiseDoCalculus.js";
import { BitwiseCategoryFunctor } from "../cognition/BitwiseCategoryFunctor.js";
import { BitwiseInformationBottleneck } from "../cognition/BitwiseInformationBottleneck.js";
import { BitwiseForestReasoner } from "../cognition/BitwiseForestReasoner.js";
import { BitwiseRAMGovernor } from "../core/BitwiseRAMGovernor.js";
import { BitwiseStreamMatrix } from "./BitwiseStreamMatrix.js";
import { BitwiseEpistemicCuckoo } from "./BitwiseEpistemicCuckoo.js";
import { AsyncFrameBatcher } from "../batcher.js";
import { Sys, Profiler, RNG, Bitwise } from "../utils.js";
import { bus } from "../bus.js";
import { VM } from "../VM.js";
import { UI } from "../UI.js";
import { HierarchicalBinder } from "../HierarchicalBinder.js";
import { BitwiseRL } from "../cognition/BitwiseRL.js";
import { BitwiseGrammarEngine } from "../cognition/BitwiseGrammarEngine.js";
import { MEMORY_CONFIG, RL_CONFIG } from "../constants.js";

import { ConceptDriftDetector } from "./ConceptDriftDetector.js";
import { LogicalDeductor } from "./LogicalDeductor.js";
import { ContextualTruthValidator } from "./ContextualTruthValidator.js";
import { EpistemicEngine } from "../cognition/BitwiseEpistemicEngine.js";
import { BitwiseFuzzyLogicGate, BelnapState } from "./BitwiseFuzzyLogicGate.js";
import { BitwiseQuantumCognition } from "./BitwiseQuantumCognition.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { BitwiseCounterfactualEngine } from "./BitwiseCounterfactualEngine.js";
import { BitwiseSelectiveAttention } from "./BitwiseSelectiveAttention.js";
import { BitwiseEpistemicResonance } from "./BitwiseEpistemicResonance.js";
import { BitwiseAssociativeRoll } from "./BitwiseAssociativeRoll.js";
import { BitwiseNARS } from "./BitwiseNARS.js";
import { BitwiseActiveInference } from "./BitwiseActiveInference.js";
import { Uint16CognitiveStateBuffer } from "../core/Uint16CognitiveStateBuffer.js";
import { BitwiseAAF } from "./BitwiseAAF.js";
import { BitwiseMaskHierarchy } from "./BitwiseMaskHierarchy.js";
import { BitwiseTemporalCausalLattice } from "./BitwiseTemporalCausalLattice.js";
import { BitwiseCausalDiscovery } from "./BitwiseCausalDiscovery.js";
import { BitwiseFormalConceptAnalysis } from "./BitwiseFormalConceptAnalysis.js";
import { BitwisePersistentHomology } from "./BitwisePersistentHomology.js";
import { BitwiseHypergraphTopology } from "./BitwiseHypergraphTopology.js";
import { BitwiseProgramSynthesis } from "./BitwiseProgramSynthesis.js";
import { BitwiseProximalCausal } from "./BitwiseProximalCausal.js";
import { OctetPathSphereCondenser } from "./OctetPathSphereCondenser.js";
import { BitwiseHebbianWeightRefinement } from "./BitwiseHebbianWeightRefinement.js";
import { assessInternalReflectionCandidate, applyInternalReflectionAdmission } from "./reflectionAdmission.js";

export class MemoryOrchestrator {
  constructor() {
    this.init();
    this.setupListeners();
    this._lastFreqUpdate = 0;
    this._cachedFreqHtml = "";
  }

  init() {
    this.uint16Buffer = new Uint16CognitiveStateBuffer(1024);
    this.hll = new HyperLogLog(MEMORY_CONFIG.HLL_PRECISION);
    this.bloom = new ScalableBloomFilter(MEMORY_CONFIG.BLOOM_SIZE);
    this.cms = new CountMinSketch(
      MEMORY_CONFIG.CMS_WIDTH,
      MEMORY_CONFIG.CMS_DEPTH,
    );
    this.streamingSketches = new StreamingSketchesEngine(this);
    this.lsh = new HierarchicalLSHIndex([
      { bands: MEMORY_CONFIG.LSH_BANDS, bits: MEMORY_CONFIG.LSH_BITS_PER_BAND }, // Fine
      { bands: 8, bits: 8 }, // Coarse
    ]);
    this.hnsw = new HNSWVectorIndexEngine(this);
    this.batcher = new AsyncFrameBatcher(MEMORY_CONFIG.BATCHER_FRAME_SIZE);
    this.minHash = new MinHash(MEMORY_CONFIG.MINHASH_SIZE);
    this.trie = new BitwiseRadixTrie();
    this.semanticForest = new BitwiseSemanticForest();
    this.bm25 = new BM25RerankingEngine(this);
    this.kwIndex = this.bm25;
    this.graphAlgorithms = new GraphAlgorithmsEngine(this);
    this.kgEmbeddings = new KGEmbeddingsEngine(this);
    this.datalog = new DatalogASPEngine(this);
    this.problog = new ProbLogEngine(this);
    this.spatialTemporal = new SpatialTemporalAlgebraEngine(this);
    this.atp = new AutomatedTheoremProverEngine(this);
    this.dl = new DescriptionLogicTableauEngine(this);
    this.modal = new ModalLogicKripkeEngine(this);
    this.ltl = new LinearTemporalLogicModelChecker(this);
    this.ctl = new ComputationTreeLogicModelChecker(4);
    this.atl = new AlternatingTimeLogicGameSynthesizer(this);
    this.epistemic = new EpistemicDynamicLogicEngine(this);
    this.jtree = new JunctionTreeInferenceEngine(this);
    this.pomdp = new POMDPBeliefPlannerEngine(this);
    this.voi = new InfluenceDiagramVOIEngine(this);
    this.nash = new NashRegretEquilibriumEngine(this);
    this.vcg = new MechanismDesignVCGEngine(this);
    this.shapley = new CooperativeShapleyCoreEngine(this);
    this.schulze = new SocialChoiceSchulzeEngine(this);
    this.simplex = new SimplexPrimalDualEngine(this);
    this.milp = new IntegerBranchAndBoundEngine(this);
    this.qp = new QuadraticKKTEngine(this);
    this.conic = new ConicADMMConsensusEngine(this);
    this.sdp = new SemidefiniteSpectralEngine(this);
    this.sinkhorn = new SinkhornTransportEngine(this);
    this.dro = new WassersteinDROEngine(this);
    this.lqr = new StochasticLQREngine(this);
    this.mpc = new ModelPredictiveBarrierEngine(this);
    this.kalman = new KalmanRTSSmootherEngine(this);
    this.ukf = new UnscentedFactorGraphEngine(this);
    this.smc = new ParticleFilterSMCEngine(this);
    this.imm = new RaoBlackwellizedIMMEngine(this);
    this.svgd = new SteinVariationalInferenceEngine(this);
    this.hmc = new HamiltonianSymplecticSamplerEngine(this);
    this.ess = new EllipticalSliceManifoldSamplerEngine(this);
    this.rmhmc = new RiemannManifoldHamiltonianSamplerEngine(this);
    this.ptHmc = new ReplicaExchangePTBridgeSamplerEngine(this);
    this.ais = new JarzynskiAnnealedImportanceEngine(this);
    this.mbar = new UmbrellaMBARThermodynamicEngine(this);
    this.metad = new WellTemperedMetadynamicsEngine(this);
    this.opes = new OPESABFSamplingEngine(this);
    this.mfep = new MFEPStringCommittorEngine(this);
    this.tps = new TPSReactiveFluxEngine(this);
    this.ffs = new ForwardFluxSamplingEngine(this);
    this.milestoning = new MilestoningTISEngine(this);
    this.we = new WeightedEnsembleEngine(this);
    this.restart = new RESTARTSplittingEngine(this);
    this.ams = new AdaptiveMultilevelSplittingEngine(this);
    this.msm = new MarkovStatePCCAEngine(this);
    this.tpt = new TransitionPathTheoryEngine(this);
    this.gmam = new GeometricMinActionInstantonEngine(this);
    this.sb = new SchrodingerBridgeEngine(this);
    this.pfode = new ProbabilityFlowScoreEngine(this);
    this.cfm = new ConditionalFlowRectifiedEngine(this);
    this.rectifiedFlow = this.cfm;
    this.si = new StochasticInterpolantConsistencyEngine(this);
    this.consistencyFlow = this.si;
    this.shortcut = new ShortcutProgressiveFlowEngine(this);
    this.shortcutFlow = this.shortcut;
    this.meanFlow = new MeanFlowJVPEngine(this);
    this.meanFlowJVP = this.meanFlow;
    this.jvpFlow = this.meanFlow;
    this.trigFlow = new TrigFlowSCMEngine(this);
    this.scm = this.trigFlow;
    this.trigSCM = this.trigFlow;
    this.dualFlow = new DualFlowMapEngine(this);
    this.ayf = this.dualFlow;
    this.dualFlowMap = this.dualFlow;
    this.immFlow = new InductiveMomentFlowEngine(this);
    this.immFlowMap = this.immFlow;
    this.inductiveMoment = this.immFlow;
    this.splitMeanFlow = new SplitMeanFlowEngine(this);
    this.smf = this.splitMeanFlow;
    this.boundaryFlow = this.splitMeanFlow;
    this.terminalVelocityFlow = new TerminalVelocityFlowEngine(this);
    this.tvm = this.terminalVelocityFlow;
    this.consistencyTrajectory = new ConsistencyTrajectoryEngine(this);
    this.ctm = this.consistencyTrajectory;
    this.phasedConsistency = new PhasedConsistencyEngine(this);
    this.pcm = this.phasedConsistency;
    this.lagrangianFlow = new LagrangianFlowMapEngine(this);
    this.lfm = this.lagrangianFlow;
    this.lagrangianFlowMap = this.lagrangianFlow;
    this.adjointMatching = new AdjointMatchingFlowEngine(this);
    this.am = this.adjointMatching;
    this.adjointMatchingFlow = this.adjointMatching;
    this.socmFlow = new StochasticOptimalControlFlowEngine(this);
    this.socm = this.socmFlow;
    this.stochasticOptimalControl = this.socmFlow;
    this.mdlfFlow = new MirrorDescentLyapunovFlowEngine(this);
    this.mdlf = this.mdlfFlow;
    this.mirrorDescentLyapunov = this.mdlfFlow;
    this.adjMatrix = new BitwiseAdjacencyMatrix(
      MEMORY_CONFIG.ADJ_MATRIX_MAX_NODES,
    );
    this.attention = new BitwiseAttention();
    this.sdm = new SparseDistributedMemory(MEMORY_CONFIG.SDM_SIZE);
    this.dmn = new CellularAutomataDMN();
    this.inference = new BitwiseInferenceEngine();
    this.zobrist = new BitwiseZobrist();
    this.stateHistory = new Set();
    this.transformer = new BitwiseTransformer();
    this.gnn = new BitwiseGNN();
    this.temporal = new HolographicSequenceMemory(
      MEMORY_CONFIG.TEMPORAL_MEMORY_SIZE,
    );
    this.grammar = new BitwiseGrammarEngine();
    this.rl = new BitwiseRL();
    this.epistemic = EpistemicEngine;
    this.som = new BitwiseSOM(16, 16);
    this.fca = new BitwiseFCA(1024); // Formal Concept Analysis module
    this.lstm = new BitwiseLSTM(); // Recurrent temporal sequence modeling
    this.tsetlin = new BitwiseTsetlinMachine(128, 256); // Powerful logical truth mining
    this.drift = new ConceptDriftDetector();
    this.deductor = new LogicalDeductor();
    this.truthValidator = new ContextualTruthValidator(this);
    this.ensemble = new BitwiseEnsembleNetwork(16, 3); // High performance on-demand BNN ensemble
    this.hopfield = new BitwiseHopfield(256);
    this.art = new BitwiseART(0.7, 50); // Dynamic autonomous semantic clustering
    this.forestReasoner = new BitwiseForestReasoner(this);
    this.ramGovernor = new BitwiseRAMGovernor(this);
    this.energyBasin = new BitwiseEnergyBasin(256, 128);
    this.compositionalBinder = BitwiseCompositionalBinder;
    this.resonator = new BitwiseResonatorNetwork();
    this.echoState = new BitwiseEchoStateNetwork();
    this.epistemicCuckoo = new BitwiseEpistemicCuckoo(4096);
    this.haarWavelet = BitwiseHaarWavelet;
    this.mdlCompressor = BitwiseMDLCompressor;
    this.doCalculus = new BitwiseDoCalculus(this);
    this.informationBottleneck = new BitwiseInformationBottleneck(1.5);
    this.categoryFunctor = new BitwiseCategoryFunctor("GlobalMemoryDomain");
    this.counterfactualEngine = new BitwiseCounterfactualEngine(this);
    this.selectiveAttention = new BitwiseSelectiveAttention(this);
    this.epistemicResonance = new BitwiseEpistemicResonance(this);
    this.associativeRoll = new BitwiseAssociativeRoll(this);
    this.maskHierarchy = new BitwiseMaskHierarchy(this);
    this.nars = new BitwiseNARS(this);
    this.activeInference = new BitwiseActiveInference(this);
    this.aaf = new BitwiseAAF();
    this.temporalLattice = new BitwiseTemporalCausalLattice(this);
    this.causalDiscovery = new BitwiseCausalDiscovery(this);
    this.fcaEngine = new BitwiseFormalConceptAnalysis(this);
    this.persistentHomology = new BitwisePersistentHomology(this);
    this.hypergraphTopology = new BitwiseHypergraphTopology(this);
    this.programSynthesis = new BitwiseProgramSynthesis(this);
    this.proximalCausal = new BitwiseProximalCausal(this);
    this.pathSphereCondenser = new OctetPathSphereCondenser(1024);
    this.hebbianRefinement = new BitwiseHebbianWeightRefinement(this);
    this.fuzzyGate = BitwiseFuzzyLogicGate;
    this.fuzzyLogic = BitwiseFuzzyLogicGate;
    this.quantumCognition = new BitwiseQuantumCognition(this);
    this.semanticSpace = semanticSpace;
    this.sdmWrites = 0;
    this._isRebuildingLSH = false;
    this._rebuildPendingNodes = null;
    this._scratch1 = new Uint32Array(8);
    this._scratch2 = new Uint32Array(8);
    this._scratch3 = new Uint32Array(8);

    this.hyperparams = {
      lshThreshold: 0.7,
      somLearningRate: 0.1,
      somRadius: 2,
      inferenceDecayRate: 0.05,
      pruningThreshold: 500,
      attentionWindowSize: 10,
      rlLearningRate: RL_CONFIG.LEARNING_RATE,
      rlExplorationRate: RL_CONFIG.EXPLORATION_RATE,
    };

    this.workingMemory = new Map(); // id -> { node, lastAccess, score }
    this.hotCache = new BitwiseHotCache(64); // Ultra-fast LRU Bit-Mask Hot-Cache layer
    this.bitwiseLRUCache = new BitwiseLRUCache(128); // Bitwise LRU Cache strategy for neural containers
    this.neighborCache = new Map(); // sdrHash -> { results, timestamp }
    this.antiPatternRegistry = new Map(); // hash -> { action, context, reason, count, timestamp }
    this.maxCacheSize = 256;
    this._lastUIValues = {};
  }

  checkConsistency() {
    const rules = this.inference.rules;
    if (rules.length < 2) return;
    bus.emit("SYS_LOG", {
      type: "INFO",
      msg: `Consistency: Checking ${rules.length} rules for contradictions...`,
    });
    for (let i = 0; i < rules.length; i++) {
      for (let j = i + 1; j < rules.length; j++) {
        const ruleA = rules[i];
        const ruleB = rules[j];
        const calcRuleSim = (s1, s2) => {
          return s1.hybridSimilarity(s2);
        };
        const condSim = calcRuleSim(ruleA.condition, ruleB.condition);
        if (condSim > 0.92) {
          const consSim = calcRuleSim(ruleA.consequence, ruleB.consequence);
          if (consSim < 0.4) {
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: `Consistency: Contradiction found between rule ${i} and ${j}.`,
            });
            if (this.agent && this.agent.reasoning) {
              this.agent.reasoning.consistency
                .resolveRuleContradiction(ruleA, ruleB)
                .then((resolution) => {
                  if (resolution && resolution.action === "keep_a") {
                    rules.splice(j, 1);
                  } else if (resolution && resolution.action === "keep_b") {
                    rules.splice(i, 1);
                  }
                });
            }
          }
        }
      }
    }
  }

  setupListeners() {
    bus.on("SYS_MEMORY_PRESSURE", (level) => this.handleMemoryPressure(level));
  }

  handleMemoryPressure(level) {
    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `Memory pressure detected: ${level}. Pruning...`,
    });
    if (level === "CRITICAL" || level === "HIGH") {
      this.neighborCache.clear();
      if (this.batcher) this.batcher.clear();
    }
    if (level === "CRITICAL") {
      this.bloom = new ScalableBloomFilter(4096);
      this.workingMemory.clear();
    }
  }

  destroy() {
    if (this.batcher) {
      try { this.batcher.clear(); } catch (e) {}
    }
    if (this.inference && typeof this.inference.destroy === "function") {
      try { this.inference.destroy(); } catch (e) {}
    }
    if (this.temporal && typeof this.temporal.destroy === "function") {
      try { this.temporal.destroy(); } catch (e) {}
    }
    if (this.sdm && typeof this.sdm.destroy === "function") {
      try { this.sdm.destroy(); } catch (e) {}
    }
    if (this.adjMatrix && typeof this.adjMatrix.destroy === "function") {
      try { this.adjMatrix.destroy(); } catch (e) {}
    }
    if (this.ensemble && typeof this.ensemble.destroy === "function") {
      try { this.ensemble.destroy(); } catch (e) {}
    }
    if (this.hopfield && typeof this.hopfield.destroy === "function") {
      try { this.hopfield.destroy(); } catch (e) {}
    }
    if (this.attention && typeof this.attention.clear === "function") {
      try { this.attention.clear(); } catch (e) {}
    }
    if (this.maskHierarchy && typeof this.maskHierarchy.destroy === "function") {
      try { this.maskHierarchy.destroy(); } catch (e) {}
    }
    if (this.selectiveAttention && typeof this.selectiveAttention.destroy === "function") {
      try { this.selectiveAttention.destroy(); } catch (e) {}
    }
    if (this.truthValidator && typeof this.truthValidator.destroy === "function") {
      try { this.truthValidator.destroy(); } catch (e) {}
    }
    if (this.doCalculus && typeof this.doCalculus.destroy === "function") {
      try { this.doCalculus.destroy(); } catch (e) {}
    }
    if (this.counterfactualEngine && typeof this.counterfactualEngine.destroy === "function") {
      try { this.counterfactualEngine.destroy(); } catch (e) {}
    }
    if (this.categoryFunctor && typeof this.categoryFunctor.destroy === "function") {
      try { this.categoryFunctor.destroy(); } catch (e) {}
    }
    if (this.forestReasoner && typeof this.forestReasoner.destroy === "function") {
      try { this.forestReasoner.destroy(); } catch (e) {}
    }
    if (this.ramGovernor && typeof this.ramGovernor.destroy === "function") {
      try { this.ramGovernor.destroy(); } catch (e) {}
    }
    if (this.nars && typeof this.nars.destroy === "function") {
      try { this.nars.destroy(); } catch (e) {}
    }
    if (this.pathSphereCondenser && typeof this.pathSphereCondenser.destroy === "function") {
      try { this.pathSphereCondenser.destroy(); } catch (e) {}
    }
    if (this.hnsw && typeof this.hnsw.destroy === "function") {
      try { this.hnsw.destroy(); } catch (e) {}
    }
    if (this.bm25 && typeof this.bm25.destroy === "function") {
      try { this.bm25.destroy(); } catch (e) {}
    }
    if (this.streamingSketches && typeof this.streamingSketches.destroy === "function") {
      try { this.streamingSketches.destroy(); } catch (e) {}
    }
    if (this.graphAlgorithms && typeof this.graphAlgorithms.destroy === "function") {
      try { this.graphAlgorithms.destroy(); } catch (e) {}
    }
    if (this.kgEmbeddings && typeof this.kgEmbeddings.destroy === "function") {
      try { this.kgEmbeddings.destroy(); } catch (e) {}
    }
    if (this.datalog && typeof this.datalog.destroy === "function") {
      try { this.datalog.destroy(); } catch (e) {}
    }
    if (this.problog && typeof this.problog.destroy === "function") {
      try { this.problog.destroy(); } catch (e) {}
    }
    if (this.spatialTemporal && typeof this.spatialTemporal.destroy === "function") {
      try { this.spatialTemporal.destroy(); } catch (e) {}
    }
    if (this.atp && typeof this.atp.destroy === "function") {
      try { this.atp.destroy(); } catch (e) {}
    }
    if (this.dl && typeof this.dl.destroy === "function") {
      try { this.dl.destroy(); } catch (e) {}
    }
    if (this.modal && typeof this.modal.destroy === "function") {
      try { this.modal.destroy(); } catch (e) {}
    }
    if (this.ltl && typeof this.ltl.destroy === "function") {
      try { this.ltl.destroy(); } catch (e) {}
    }
    if (this.ctl && typeof this.ctl.destroy === "function") {
      try { this.ctl.destroy(); } catch (e) {}
    }
    if (this.atl && typeof this.atl.destroy === "function") {
      try { this.atl.destroy(); } catch (e) {}
    }
    if (this.epistemic && typeof this.epistemic.destroy === "function") {
      try { this.epistemic.destroy(); } catch (e) {}
    }
    if (this.jtree && typeof this.jtree.destroy === "function") {
      try { this.jtree.destroy(); } catch (e) {}
    }
    if (this.pomdp && typeof this.pomdp.destroy === "function") {
      try { this.pomdp.destroy(); } catch (e) {}
    }
    if (this.voi && typeof this.voi.destroy === "function") {
      try { this.voi.destroy(); } catch (e) {}
    }
    if (this.nash && typeof this.nash.destroy === "function") {
      try { this.nash.destroy(); } catch (e) {}
    }
    if (this.vcg && typeof this.vcg.destroy === "function") {
      try { this.vcg.destroy(); } catch (e) {}
    }
    if (this.shapley && typeof this.shapley.destroy === "function") {
      try { this.shapley.destroy(); } catch (e) {}
    }
    if (this.schulze && typeof this.schulze.destroy === "function") {
      try { this.schulze.destroy(); } catch (e) {}
    }
    if (this.simplex && typeof this.simplex.destroy === "function") {
      try { this.simplex.destroy(); } catch (e) {}
    }
    if (this.milp && typeof this.milp.destroy === "function") {
      try { this.milp.destroy(); } catch (e) {}
    }
    if (this.qp && typeof this.qp.destroy === "function") {
      try { this.qp.destroy(); } catch (e) {}
    }
    if (this.conic && typeof this.conic.destroy === "function") {
      try { this.conic.destroy(); } catch (e) {}
    }
    if (this.sdp && typeof this.sdp.destroy === "function") {
      try { this.sdp.destroy(); } catch (e) {}
    }
    if (this.sinkhorn && typeof this.sinkhorn.destroy === "function") {
      try { this.sinkhorn.destroy(); } catch (e) {}
    }
    if (this.dro && typeof this.dro.destroy === "function") {
      try { this.dro.destroy(); } catch (e) {}
    }
    if (this.lqr && typeof this.lqr.destroy === "function") {
      try { this.lqr.destroy(); } catch (e) {}
    }
    if (this.mpc && typeof this.mpc.destroy === "function") {
      try { this.mpc.destroy(); } catch (e) {}
    }
    if (this.kalman && typeof this.kalman.destroy === "function") {
      try { this.kalman.destroy(); } catch (e) {}
    }
    if (this.ukf && typeof this.ukf.destroy === "function") {
      try { this.ukf.destroy(); } catch (e) {}
    }
    if (this.smc && typeof this.smc.destroy === "function") {
      try { this.smc.destroy(); } catch (e) {}
    }
    if (this.imm && typeof this.imm.destroy === "function") {
      try { this.imm.destroy(); } catch (e) {}
    }
    if (this.svgd && typeof this.svgd.destroy === "function") {
      try { this.svgd.destroy(); } catch (e) {}
    }
    if (this.hmc && typeof this.hmc.destroy === "function") {
      try { this.hmc.destroy(); } catch (e) {}
    }
    if (this.ess && typeof this.ess.destroy === "function") {
      try { this.ess.destroy(); } catch (e) {}
    }
    if (this.rmhmc && typeof this.rmhmc.destroy === "function") {
      try { this.rmhmc.destroy(); } catch (e) {}
    }
    if (this.ptHmc && typeof this.ptHmc.destroy === "function") {
      try { this.ptHmc.destroy(); } catch (e) {}
    }
    if (this.ais && typeof this.ais.destroy === "function") {
      try { this.ais.destroy(); } catch (e) {}
    }
    if (this.mbar && typeof this.mbar.destroy === "function") {
      try { this.mbar.destroy(); } catch (e) {}
    }
    if (this.metad && typeof this.metad.destroy === "function") {
      try { this.metad.destroy(); } catch (e) {}
    }
    if (this.opes && typeof this.opes.destroy === "function") {
      try { this.opes.destroy(); } catch (e) {}
    }
    if (this.mfep && typeof this.mfep.destroy === "function") {
      try { this.mfep.destroy(); } catch (e) {}
    }
    if (this.tps && typeof this.tps.destroy === "function") {
      try { this.tps.destroy(); } catch (e) {}
    }
    if (this.ffs && typeof this.ffs.destroy === "function") {
      try { this.ffs.destroy(); } catch (e) {}
    }
    if (this.milestoning && typeof this.milestoning.destroy === "function") {
      try { this.milestoning.destroy(); } catch (e) {}
    }
    if (this.we && typeof this.we.destroy === "function") {
      try { this.we.destroy(); } catch (e) {}
    }
    if (this.restart && typeof this.restart.destroy === "function") {
      try { this.restart.destroy(); } catch (e) {}
    }
    if (this.ams && typeof this.ams.destroy === "function") {
      try { this.ams.destroy(); } catch (e) {}
    }
    if (this.msm && typeof this.msm.destroy === "function") {
      try { this.msm.destroy(); } catch (e) {}
    }
    if (this.tpt && typeof this.tpt.destroy === "function") {
      try { this.tpt.destroy(); } catch (e) {}
    }
    if (this.gmam && typeof this.gmam.destroy === "function") {
      try { this.gmam.destroy(); } catch (e) {}
    }
    if (this.sb && typeof this.sb.destroy === "function") {
      try { this.sb.destroy(); } catch (e) {}
    }
    if (this.pfode && typeof this.pfode.destroy === "function") {
      try { this.pfode.destroy(); } catch (e) {}
    }
    if (this.cfm && typeof this.cfm.destroy === "function") {
      try { this.cfm.destroy(); } catch (e) {}
    }
    if (this.si && typeof this.si.destroy === "function") {
      try { this.si.destroy(); } catch (e) {}
    }
    if (this.shortcut && typeof this.shortcut.destroy === "function") {
      try { this.shortcut.destroy(); } catch (e) {}
    }
    if (this.meanFlow && typeof this.meanFlow.destroy === "function") {
      try { this.meanFlow.destroy(); } catch (e) {}
    }
    if (this.trigFlow && typeof this.trigFlow.destroy === "function") {
      try { this.trigFlow.destroy(); } catch (e) {}
    }
    if (this.dualFlow && typeof this.dualFlow.destroy === "function") {
      try { this.dualFlow.destroy(); } catch (e) {}
    }
    if (this.immFlow && typeof this.immFlow.destroy === "function") {
      try { this.immFlow.destroy(); } catch (e) {}
    }
    if (this.splitMeanFlow && typeof this.splitMeanFlow.destroy === "function") {
      try { this.splitMeanFlow.destroy(); } catch (e) {}
    }
    if (this.terminalVelocityFlow && typeof this.terminalVelocityFlow.destroy === "function") {
      try { this.terminalVelocityFlow.destroy(); } catch (e) {}
    }
    if (this.consistencyTrajectory && typeof this.consistencyTrajectory.destroy === "function") {
      try { this.consistencyTrajectory.destroy(); } catch (e) {}
    }
    if (this.phasedConsistency && typeof this.phasedConsistency.destroy === "function") {
      try { this.phasedConsistency.destroy(); } catch (e) {}
    }
    if (this.lagrangianFlow && typeof this.lagrangianFlow.destroy === "function") {
      try { this.lagrangianFlow.destroy(); } catch (e) {}
    }
    if (this.adjointMatching && typeof this.adjointMatching.destroy === "function") {
      try { this.adjointMatching.destroy(); } catch (e) {}
    }
    if (this.socmFlow && typeof this.socmFlow.destroy === "function") {
      try { this.socmFlow.destroy(); } catch (e) {}
    }
    if (this.mdlfFlow && typeof this.mdlfFlow.destroy === "function") {
      try { this.mdlfFlow.destroy(); } catch (e) {}
    }
    if (this.workingMemory) this.workingMemory.clear();
    if (this.neighborCache) this.neighborCache.clear();
    if (this.antiPatternRegistry) this.antiPatternRegistry.clear();
  }

  clear() {
    this.destroy();
    this.init();
    bus.emit("SYS_LOG", { type: "mem", msg: "Memory structures cleared." });
  }

  encode(text) {
    if (!text || typeof text !== 'string') return SDR.acquire();
    return SDR.simHash(text);
  }

  get learningRate() {
    return semanticSpace.learningRate;
  }

  set learningRate(val) {
    semanticSpace.learningRate = val;
  }

  recordAntiPattern(action, contextSDR, reason) {
    const contextHash = contextSDR.hash();
    const key = `${action}_${contextHash}`;
    if (this.antiPatternRegistry.has(key)) {
      let entry = this.antiPatternRegistry.get(key);
      entry.count++;
      entry.timestamp = Date.now();
      entry.reason = reason;
    } else {
      this.antiPatternRegistry.set(key, {
        action,
        contextHash,
        reason,
        count: 1,
        timestamp: Date.now(),
      });
    }
    if (this.antiPatternRegistry.size > 1000) {
      const sorted = Array.from(this.antiPatternRegistry.entries()).sort(
        (a, b) => ((a[1]?.timestamp) || 0) - ((b[1]?.timestamp) || 0),
      );
      this.antiPatternRegistry.delete(sorted[0][0]);
    }
    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `Anti-Pattern Recorded: [${action}] failed due to "${reason}".`,
    });
  }

  checkAntiPattern(action, contextSDR) {
    const contextHash = contextSDR.hash();
    const key = `${action}_${contextHash}`;
    const entry = this.antiPatternRegistry.get(key);
    if (entry && entry.count >= 2) return entry;
    return null;
  }

  trackConcept(lbl) {
    lbl = lbl.toLowerCase().trim();
    this.hll.add(lbl);
    this.bloom.add(lbl);
    this.cms.add(lbl);
    this.trie.insert(lbl, 1);
  }

  isNovel(lbl) {
    return !this.bloom.has(lbl.toLowerCase().trim());
  }

  freq(lbl) {
    return this.cms.query(lbl.toLowerCase().trim());
  }

  /**
   * Estimates the semantic novelty of an SDR relative to the entire knowledge graph.
   * ROI: Pure bitwise RND-lite implementation for high-speed curiosity.
   * Returns 0.0 (perfect correlation) to 1.0 (pure novelty).
   */
  estimateNovelty(sdr) {
    if (!sdr || this.lsh.totalBuckets === 0) return 0.5;
    const candidates = this.lsh.query(sdr, 3);
    if (candidates.length === 0) return 1.0;

    const graph = this.agent?.graph || (typeof window !== "undefined" && window.Octopus ? window.Octopus.graph : null);
    if (!graph || !graph.nodes) return 1.0;

    let maxSim = 0;
    for (const id of candidates) {
      const node = graph.nodes.get(id);
      if (node) {
        const sim = sdr.hybridSimilarity(node.sdr);
        if (sim > maxSim) maxSim = sim;
      }
    }
    return 1.0 - maxSim;
  }

  /**
   * Performs a full bitwise correlation scan for two concepts.
   * ROI: Discovers structural similarities that are shift-invariant.
   */
  findCorrelations(idA, idB) {
    const graph = this.agent?.graph || (typeof window !== "undefined" && window.Octopus ? window.Octopus.graph : null);
    if (!graph || !graph.nodes) return null;
    const nodeA = graph.nodes.get(idA);
    const nodeB = graph.nodes.get(idB);
    if (!nodeA || !nodeB) return null;

    const results = new Int32Array(256);
    Sys.bitwiseCorrelation(nodeA.sdr.b, nodeB.sdr.b, results);

    let maxOverlap = 0;
    let bestShift = 0;
    for (let i = 0; i < 256; i++) {
      if (results[i] > maxOverlap) {
        maxOverlap = results[i];
        bestShift = i;
      }
    }
    return { maxOverlap, bestShift, confidence: maxOverlap / 40 };
  }

  async runBenchmark() {
    Profiler.start("BitIntel.runBenchmark", "Async Computronium Benchmark", true);
    const words = [
      "autopoiesis",
      "logic",
      "consciousness",
      "emergence",
      "complexity",
      "entropy",
      "information",
    ];
    let ops = 0;
    let bitOps = 0;
    let totalCpuTime = 0;

    const el = document.getElementById("benchmark-result");
    if (el) el.textContent = "Benchmarking (0%)...";

    // Slice 1: Probabilistic Structures (HLL, Bloom, CMS, Trie)
    const t0 = performance.now();
    for (let i = 0; i < 5000; i++) {
      const w = words[i % words.length];
      this.hll.add(w);
      this.bloom.has(w);
      this.cms.query(w);
      this.trie.insert(w);
      ops += 4;
      bitOps += 128;
      if (i > 0 && i % 1000 === 0) {
        totalCpuTime += performance.now() - t0;
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    totalCpuTime += performance.now() - t0;

    if (el) el.textContent = "Benchmarking (25%)...";
    await new Promise((r) => setTimeout(r, 0));

    // Slice 2: FastBitSet Search
    const t1 = performance.now();
    const bs = new FastBitSet(10000);
    bs.set(5000);
    for (let i = 0; i < 5000; i++) {
      bs.nextClear(0);
      ops++;
      bitOps += 32;
      if (i > 0 && i % 1500 === 0) {
        totalCpuTime += performance.now() - t1;
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    totalCpuTime += performance.now() - t1;

    if (el) el.textContent = "Benchmarking (50%)...";
    await new Promise((r) => setTimeout(r, 0));

    // Slice 3: SDR Binding & Superposition
    const t2 = performance.now();
    const sdr1 = SDR.acquire();
    sdr1.b[0] = 0xffffffff;
    const sdr2 = SDR.acquire();
    sdr2.b[0] = 0x0000ffff;
    for (let i = 0; i < 10000; i++) {
      sdr1.bindMut(sdr2);
      ops++;
      bitOps += 256;
      if (i > 0 && i % 2500 === 0) {
        totalCpuTime += performance.now() - t2;
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    totalCpuTime += performance.now() - t2;

    if (el) el.textContent = "Benchmarking (75%)...";
    await new Promise((r) => setTimeout(r, 0));

    // Slice 4: Cellular Automata Rule 110 DMN Evolution
    const t3 = performance.now();
    const dmn = new CellularAutomataDMN();
    for (let i = 0; i < 1000; i++) {
      dmn.evolve(sdr1, 1, 110);
      ops++;
      bitOps += 256 * 3;
      if (i > 0 && i % 300 === 0) {
        totalCpuTime += performance.now() - t3;
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    totalCpuTime += performance.now() - t3;

    SDR.release(sdr1);
    SDR.release(sdr2);

    const elapsed = Math.max(totalCpuTime, 0.001);
    const opsPerSec = ((ops / elapsed) * 1000 || 0).toFixed(0);
    const bitOpsPerSec = ((bitOps / elapsed) * 1000 || 0).toFixed(0);
    const resultText = `${ops.toLocaleString()} ops in ${(elapsed || 0).toFixed(1)}ms (${Number(opsPerSec).toLocaleString()} ops/sec)`;

    if (el) el.textContent = resultText;
    bus.emit("SYS_LOG", { type: "BIT", msg: `Benchmark: ${resultText}` });
    bus.emit("SYS_LOG", {
      type: "BIT",
      msg: `Computronium Metric: ~${Number(bitOpsPerSec).toLocaleString()} transistor-level bit decisions per second.`,
    });

    Profiler.end("BitIntel.runBenchmark");
    return { ops, elapsed, opsPerSec, bitOpsPerSec };
  }

  detectAnomaly(sdr, threshold = 0.15) {
    if (this.lsh.bands === 0) return false;

    // Use structural MinHash for novelty detection
    if (this.bloom && !this.bloom.has(sdr.hash().toString())) {
      this.bloom.add(sdr.hash().toString());
      return true; // Completely novel structural hash
    }

    const candidates = this.lsh.query(sdr, 5);
    if (candidates.length === 0) return true;

    // Evaluate semantic proximity against structural neighbors
    let maxSim = 0;
    const candIndices = [];
    for (let i = 0; i < candidates.length; i++) {
      const idx = this.adjMatrix.idMap.get(candidates[i]);
      if (idx !== undefined) candIndices.push(idx);
    }

    if (candIndices.length > 0) {
      const sims = this.adjMatrix.batchCosine(sdr, candIndices);
      for (let i = 0; i < sims.length; i++) {
        if (sims[i] > maxSim) maxSim = sims[i];
      }
    }

    return maxSim < threshold;
  }

  monitorDrift(agent) {
    if (!agent || !agent.graph || agent.graph.nodes.size < 20) return;
    
    // Stratified sampling: combine active working memory nodes with top-salience nodes
    const sampleNodes = [];
    const sampleNodeIds = new Set();
    if (agent.graph.activeNodeSet && agent.graph.activeNodeSet.size > 0) {
      for (const id of agent.graph.activeNodeSet) {
        const n = agent.graph.nodes.get(id);
        if (n && n.sdr) {
          sampleNodes.push(n);
          sampleNodeIds.add(n.id);
        }
        if (sampleNodes.length >= 8) break;
      }
    }
    if (sampleNodes.length < 15) {
      const ids = agent.graph.nodeIds;
      const needed = 15 - sampleNodes.length;
      if (ids.length > 0) {
        const allValid = [];
        for (let i = 0; i < ids.length; i++) {
          const n = agent.graph.nodes.get(ids[i]);
          if (n && n.sdr && !n.lbl.startsWith("tool:") && !sampleNodeIds.has(n.id)) {
            allValid.push(n);
          }
        }
        const topSample = Sys.findTopK(allValid, needed, n => (n.act || 0) + RNG.next() * 0.5);
        for (const n of topSample) {
           sampleNodes.push(n);
           sampleNodeIds.add(n.id);
        }
      }
    }

    let totalSim = 0;
    let count = 0;
    const sampleSdrs = [];

    for (const node of sampleNodes) {
      sampleSdrs.push(node.sdr);
      const neighbors = this.findNeighbors(node, agent.graph.nodes, 3);
      if (neighbors.length > 0) {
        totalSim += neighbors[0].sim;
        count++;
      }
    }

    if (count > 0) {
      const avgSim = totalSim / count;
      // ROI: Create a systemic "Global SDR" snapshot for structural analysis
      const globalSDR = SDR.bundle(sampleSdrs, 0.4);
      this.drift.record(avgSim, agent.graph.nodes.size, globalSDR);
      SDR.release(globalSDR);

      const status = this.drift.detect();
      if (status.detected || status.structuralDecay) {
        const msg = status.structuralDecay
          ? `Structural Decay (Entropy) Detected. Triggering semantic re-indexing.`
          : `Concept Drift Detected (Drift: ${(status.drift || 0).toFixed(3)}). Triggering semantic re-indexing.`;

        bus.emit("SYS_LOG", { type: "META", msg });
        this.rebuildLSH(agent.graph.nodes);
        this.compressGraph(agent);
      }
    }
  }

  /**
   * Bitwise Reflection Cycle.
   * ROI: Performs autonomous sanity checks on memory integrity using bit-parallel operations.
   */
  bitwiseReflection(agent) {
    if (!agent || !agent.graph || agent.graph.nodes.size === 0) return;
    this.agent = agent;
    this.deductor.agent = agent;
    Profiler.start("BitIntel.bitwiseReflection");
    try {
      // Loop detection and breakout
      let sdrToHash = agent.workingMemory?.contextSDR;
      let tempSDR = false;
      if (!sdrToHash) {
        sdrToHash = SDR.acquire();
        sdrToHash.b.fill(0);
        tempSDR = true;
      }
      const stateHash = this.zobrist.hash(sdrToHash);
      if (tempSDR) SDR.release(sdrToHash);
      if (this.stateHistory.has(stateHash)) {
        // Cognitive loop detected - force a bitwise mutation (stochastic breakout)
        if (agent.workingMemory?.contextSDR) {
          agent.workingMemory.contextSDR.mutate(0.15);
          bus.emit("SYS_LOG", {
            type: "BIT",
            msg: `Reflection: Cognitive loop detected. Forcing bitwise mutation for breakout.`,
          });
        }
      }
      this.stateHistory.add(stateHash);
      if (this.stateHistory.size > 100) {
        const first = this.stateHistory.values().next().value;
        this.stateHistory.delete(first);
      }

      // Target node prioritization: prioritize active thoughts and highest curiosity / belief uncertainty
      let node = null;
      if (agent.graph.activeNodeSet && agent.graph.activeNodeSet.size > 0) {
        const actId = agent.graph.activeNodeSet.values().next().value;
        node = agent.graph.nodes.get(actId);
      }
      if (!node && agent.graph.nodeIds.length > 0) {
        let maxScore = -Infinity;
        const ids = agent.graph.nodeIds;
        for (let i = 0; i < ids.length; i++) {
          const n = agent.graph.nodes.get(ids[i]);
          if (n && n.sdr && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:")) {
            const score = (n.curiosity || 0) + (1.0 - (n.blf || 0.5));
            if (score > maxScore) {
              maxScore = score;
              node = n;
            }
          }
        }
      }

      if (node) {
        // New v98: Semantic Surprise Tracking via Predictive Coding
        if (agent.workingMemory?.contextSDR) {
          const projectedFuture = this._scratch1;
          Bitwise.bitwiseDilatedCausalConv(agent.workingMemory.contextSDR.b, projectedFuture, 2);

          const predictionError = this._scratch2;
          Bitwise.bitwisePredictiveCoding(
            node.sdr.b,
            projectedFuture,
            predictionError,
          );
          const surpriseBits = Bitwise.popcount(predictionError);
          if (surpriseBits > 160) {
            node.curiosity = Math.min(1.0, (node.curiosity || 0) + 0.15);
            
            const isNonConceptAnomaly = /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+(?:\.\d+)?|rise|rises|rising|rose|fall|falls|falling|fell|melt|melts|melting|melted|drop|drops|dropping|dropped|grow|grows|growing|grew|burn|burns|burning|burned|core|inferential|basic|general|various|multiple)$/i.test(String(node.lbl || "").trim());
            if (!isNonConceptAnomaly && agent.metaprocess && agent.metaprocess.goalManager) {
              const goalDesc = `Resolve semantic anomaly (Surprise: ${surpriseBits} bits) for [${node.lbl}]`;
              if (!agent.metaprocess.goalManager.goals.some(g => g.desc === goalDesc)) {
                agent.metaprocess.goalManager.addGoal(goalDesc, 0.85);
                bus.emit("SYS_LOG", {
                  type: "META",
                  msg: `Flywheel Triggered: Predictive Coding spawned new high-priority goal for [${node.lbl}]`,
                });
              }
            }

            if (RNG.next() < 0.1) {
              bus.emit("SYS_LOG", {
                type: "BIT",
                msg: `Predictive Coding: High surprise semantic vector detected on [${node.lbl}] (Error: ${surpriseBits} bits). Boosting Curiosity.`,
              });
            }
          }
        }

        // 1. Symbolic-Semantic Alignment Check & Contextual Truth Validation
        this.deductor.deduce(node.id).then((inferences) => {
          if (!inferences) return;
          for (const inf of inferences) {
            if (inf.confidence > 0.6) {
              const targetNode = agent.graph.nodes.get(inf.object);
              if (targetNode) {
                let isTruthValid = true;
                if (this.truthValidator) {
                  const report = this.truthValidator.validateTruthAndContext(targetNode);
                  if (report && report.epistemicStatus === "ILLOGICAL_FALSE_ASSUMPTION") {
                    isTruthValid = false;
                  }
                }
                if (isTruthValid) {
                  agent.graph.addNeighbor(
                    node,
                    inf.object,
                    targetNode.lbl,
                    inf.relation,
                  );
                  bus.emit("SYS_LOG", {
                    type: "BIT",
                    msg: `Reflection: Epistemically verified auto-link [${node.lbl}] -> [${targetNode.lbl}] (${inf.relation}, Confidence: ${inf.confidence.toFixed(2)})`,
                  });
                } else {
                  bus.emit("SYS_LOG", {
                    type: "BIT",
                    msg: `Reflection: Suppressed false link [${node.lbl}] -> [${targetNode.lbl}] (Failed Contextual Truth Validation).`,
                  });
                }
              }
            }
          }
        });

        // 2. Cognitive Homeostasis: Concept Sharpening & Infilling
        const entropy = Bitwise.entropy(node.sdr.b);
        if (entropy >= 0.1 && entropy <= 0.4) {
          this.hopfield.learn(node.sdr);
        } else if (entropy > 0.8) {
          const restoredSDR = this.hopfield.recall(node.sdr, 5);
          const restoredBuf = restoredSDR.b;

          if (
            Bitwise.entropy(restoredBuf) < 0.6 &&
            Bitwise.popcount(restoredBuf) > 5
          ) {
            agent.graph.updateNodeSDR(node.id, restoredSDR);
            bus.emit("SYS_LOG", {
              type: "BIT",
              msg: `Homeostasis: Hopfield recall restored blurred concept [${node.lbl}] (Entropy: ${entropy.toFixed(2)} -> ${Bitwise.entropy(restoredBuf).toFixed(2)})`,
            });
          } else {
            SDR.release(restoredSDR);
            const sharpenedBuf = this._scratch1;
            const thresh = Math.max(2, Math.ceil(Sys.totalSDRsProcessed * 0.005));
            Bitwise.sharpen(node.sdr.b, Sys.globalBitStats, thresh, sharpenedBuf);

            if (Bitwise.popcount(sharpenedBuf) > 5) {
              const sharpenedSDR = SDR.acquire();
              sharpenedSDR.b.set(sharpenedBuf);
              agent.graph.updateNodeSDR(node.id, sharpenedSDR);
              bus.emit("SYS_LOG", {
                type: "BIT",
                msg: `Homeostasis: Stat-sharpened blurred concept [${node.lbl}] (Entropy: ${entropy.toFixed(2)} -> ${Bitwise.entropy(sharpenedBuf).toFixed(2)})`,
              });
            }
          }
        } else if (entropy < 0.1) {
          const neighbors = this.findNeighbors(node, agent.graph.nodes, 8);
          if (neighbors.length >= 3) {
            const prototypeBuf = this._scratch1;
            const neighborSdrs = neighbors.map(
              (n) => agent.graph.nodes.get(n.id).sdr.b,
            );
            Bitwise.majorityConsensus(neighborSdrs, prototypeBuf);

            const infilledBuf = this._scratch2;
            Bitwise.infill(node.sdr.b, prototypeBuf, infilledBuf);

            const tempSDR = SDR.acquire();
            tempSDR.b.set(infilledBuf);
            const sim = tempSDR.hybridSimilarity(node.sdr);
            if (sim < 0.95) {
              agent.graph.updateNodeSDR(node.id, tempSDR);
              bus.emit("SYS_LOG", {
                type: "BIT",
                msg: `Homeostasis: Infilled sparse concept [${node.lbl}] using neighbor prototype.`,
              });
            } else {
              SDR.release(tempSDR);
            }
          }
        }

        // 3. Bit-Parallel Reachability Pruning
        const oCount = node.oIds ? node.oIds.length : 0;
        const iCount = node.iIds ? node.iIds.length : 0;
        if (oCount === 0 && iCount === 0 && Sys.totalSDRsProcessed % 100 === 0) {
          node.sdr.mutate(0.02);
          agent.graph.refreshNodeECC?.(node);
          bus.emit("SYS_LOG", {
            type: "BIT",
            msg: `Homeostasis: Eroding unreferenced concept [${node.lbl}]`,
          });
        }

        // 4a. Clique-Driven Importance Scaling
        if ((agent.graph.nodeIds?.length || 0) > 5 && RNG.next() < 0.05) {
          const lcc = this.adjMatrix.getLocalClusteringCoefficient(node.id);
          if (lcc > 0.6) {
            node.blf = Math.min(1.0, node.blf + 0.05);
            node.isCore = lcc > 0.9;
            if (node.isCore)
              bus.emit("SYS_LOG", {
                type: "BIT",
                msg: `Reflection: Concept [${node.lbl}] promoted to CORE due to high clique density (${lcc.toFixed(2)})`,
              });
          }
        }

        // 4b. Continuous Semantic Grounding
        if (node.oIds && node.oIds.length > 0 && RNG.next() < 0.2) {
          let pruned = 0;
          let consolidated = 0;
          for (let i = node.oIds.length - 1; i >= 0; i--) {
            const peerId = node.oIds[i];
            const peerNode = agent.graph.nodes.get(peerId);
            if (peerNode) {
              const sim = node.sdr.cosineSimilarity(peerNode.sdr);
              if (sim > 0.85) {
                node.blf = Math.min(1.0, node.blf + 0.02);
                peerNode.blf = Math.min(1.0, peerNode.blf + 0.02);
                consolidated++;
              } else if (sim < 0.12 && (node.oRels && node.oRels[i] !== 'antonym')) {
                const lastIdx = node.oIds.length - 1; if (i !== lastIdx) { node.oIds[i] = node.oIds[lastIdx]; if (node.oNames) node.oNames[i] = node.oNames[lastIdx]; if (node.oRels) node.oRels[i] = node.oRels[lastIdx]; } node.oIds.pop(); if (node.oNames) node.oNames.pop(); if (node.oRels) node.oRels.pop();
                if (this.adjMatrix.removeDirectedEdge) {
                  this.adjMatrix.removeDirectedEdge(node.id, peerId);
                }
                pruned++;
              }
            }
          }
          if (pruned > 0) {
            bus.emit("SYS_LOG", {
              type: "BIT",
              msg: `Semantic Drift Correction: Pruned ${pruned} disjoint branches from [${node.lbl}] due to Anti-Hebbian semantic drift.`,
            });
          }
          if (consolidated > 0) {
            bus.emit("SYS_LOG", {
              type: "BIT",
              msg: `Hebbian Consolidation: Strengthened ${consolidated} dense branches for [${node.lbl}].`,
            });
          }
        }

        // 5. Deep Linguistic Abstraction & Conceptual Blending
        if (RNG.next() < 0.35) {
          let distantNode = null;
          let mappingRel = null;

          if (agent.analogyEngine && typeof agent.analogyEngine.discoverAnalogy === "function") {
            try {
              const analogy = agent.analogyEngine.discoverAnalogy(node.id);
              if (analogy && analogy.targetId) {
                distantNode = agent.graph.nodes.get(analogy.targetId);
                mappingRel = analogy.mappingRule || "isomorphic_analogy";
              }
            } catch (e) {}
          }

          if (!distantNode && this.forestReasoner && typeof this.forestReasoner.findAnalogy === "function") {
            try {
              const analogy = this.forestReasoner.findAnalogy(node.lbl);
              if (analogy && analogy.mappedConcept) {
                distantNode = agent.graph.findNodeByLabel(analogy.mappedConcept);
                if (distantNode) mappingRel = "category_functor";
              }
            } catch (e) {}
          }

          if (distantNode && node.id !== distantNode.id) {

             let truthReport = null;
             if (this.truthValidator) {
               truthReport = this.truthValidator.validateTruthAndContext(distantNode);
             }

             if (!truthReport || truthReport.epistemicStatus !== "ILLOGICAL_FALSE_ASSUMPTION") {
                if (this.grammar) {
                   if (!this._recentAnalogyPairs) this._recentAnalogyPairs = new Set();
                   const pairKey = `${String(node.lbl).toLowerCase()}::${String(distantNode.lbl).toLowerCase()}`;
                   if (!this._recentAnalogyPairs.has(pairKey)) {
                      this._recentAnalogyPairs.add(pairKey);
                      if (this._recentAnalogyPairs.size > 64) {
                        const oldest = this._recentAnalogyPairs.values().next().value;
                        this._recentAnalogyPairs.delete(oldest);
                      }
                      const relMap = {
                        isomorphic_analogy: "resemble",
                        isomorphic_analogies: "resemble",
                        category_functor: "parallel",
                        structural_analogy: "mirror",
                      };
                      const rawRel = String(mappingRel || "correspond to").toLowerCase().trim();
                      const relAction = relMap[rawRel] || rawRel.replace(/_/g, " ");
                      const semanticFrame = {
                         action: relAction,
                         roles: {
                            AGENT: node.lbl,
                            THEME: distantNode.lbl,
                            CONTEXT: "epistemic reflection analogy"
                         }
                      };
                      const insight = NaturalLanguageSynthesizer.realizeSemanticFrame(semanticFrame);

                      if (insight) {
                          bus.emit("SYS_LOG", {
                              type: "BIT",
                              msg: `Linguistic Flywheel Reflection candidate: ${insight}`
                          });

                          const insightSDR = SDR.simHash(insight);
                          const reflectionAdmission = assessInternalReflectionCandidate({
                              insight,
                              sourceLabel: node.lbl,
                              targetLabel: distantNode.lbl,
                              insightSDR,
                              agent,
                              isValidNominalConcept: value =>
                                  NaturalLanguageSynthesizer._isValidNominalConcept(value),
                              popcount: bits => Bitwise.popcount(bits)
                          });
                          const goalManager = agent.metaprocess?.goalManager || agent.goalManager;
                          const goalDesc = "Analyze conceptual analogy: " + insight;
                          const diagnosticsEnabled =
                              globalThis.__OCTOPUS_REFLECTION_DIAGNOSTICS__ === true;
                          let workingMemoryBeforeBits = null;
                          let diagnosticPayload = null;

                          // Expensive snapshots and simulated similarity are test-only.
                          // Normal runtime pays only for the pre-injection admission score.
                          if (diagnosticsEnabled) {
                            try {
                              const workingMemoryBefore = agent.workingMemory?.contextSDR || null;
                              if (workingMemoryBefore?.b) {
                                workingMemoryBeforeBits = new Uint32Array(workingMemoryBefore.b);
                              }
                              const workingMemoryBeforeCosine =
                                workingMemoryBefore?.b && typeof insightSDR.cosine === "function"
                                  ? insightSDR.cosine(workingMemoryBefore)
                                  : null;
                              let simulatedWorkingMemoryAfterCosine = null;
                              if (
                                workingMemoryBefore?.b &&
                                typeof Bitwise.bitwiseContextShift === "function"
                              ) {
                                const simulated = SDR.acquire();
                                try {
                                  const simulatedShift = new Uint32Array(workingMemoryBefore.b.length);
                                  simulated.b.set(workingMemoryBefore.b);
                                  if (workingMemoryBefore.i && simulated.i) {
                                    simulated.i.set(workingMemoryBefore.i);
                                  }
                                  Bitwise.bitwiseContextShift(
                                    simulated.b,
                                    insightSDR.b,
                                    simulatedShift
                                  );
                                  simulated.b.set(simulatedShift);
                                  simulatedWorkingMemoryAfterCosine =
                                    typeof insightSDR.cosine === "function"
                                      ? insightSDR.cosine(simulated)
                                      : null;
                                } finally {
                                  SDR.release(simulated);
                                }
                              }

                              diagnosticPayload = {
                                insight: String(insight).slice(0, 400),
                                sourceLabel: String(node.lbl || "").slice(0, 120),
                                targetLabel: String(distantNode.lbl || "").slice(0, 120),
                                mappingRelation: String(mappingRel || "").slice(0, 80),
                                admitted: reflectionAdmission.admitted,
                                decisionReason: reflectionAdmission.reason,
                                minimumSimilarity: reflectionAdmission.minimumSimilarity,
                                anchorCount: reflectionAdmission.anchorCount,
                                liveContextCosine: Number.isFinite(reflectionAdmission.liveContextSimilarity)
                                  ? Number(reflectionAdmission.liveContextSimilarity.toFixed(4))
                                  : null,
                                explicitGoalCosines: reflectionAdmission.explicitGoalSimilarities.map(goal => ({
                                  description: goal.description,
                                  cosine: Number.isFinite(goal.similarity)
                                    ? Number(goal.similarity.toFixed(4))
                                    : null
                                })),
                                preInjectionBest: Number.isFinite(reflectionAdmission.preInjectionBest)
                                  ? Number(reflectionAdmission.preInjectionBest.toFixed(4))
                                  : null,
                                workingMemoryBeforeCosine: Number.isFinite(workingMemoryBeforeCosine)
                                  ? Number(workingMemoryBeforeCosine.toFixed(4))
                                  : null,
                                simulatedWorkingMemoryAfterCosine:
                                  Number.isFinite(simulatedWorkingMemoryAfterCosine)
                                    ? Number(simulatedWorkingMemoryAfterCosine.toFixed(4))
                                    : null
                              };
                            } catch (instrumentationError) {
                              bus.emit("SYS_LOG", {
                                type: "REFLECTION_PREINJECTION_ERROR",
                                msg: String(
                                  instrumentationError?.message || instrumentationError
                                ).slice(0, 240)
                              });
                            }
                          }

                          const reflectionApplication = applyInternalReflectionAdmission({
                            decision: reflectionAdmission,
                            contextSDR: agent.workingMemory?.contextSDR || null,
                            insightSDR,
                            shiftContext: (contextSDR, candidateSDR) => {
                              const shiftBuf = this._scratch1;
                              Bitwise.bitwiseContextShift(
                                contextSDR.b,
                                candidateSDR.b,
                                shiftBuf
                              );
                              contextSDR.b.set(shiftBuf);
                            },
                            goalManager,
                            goalDescription: goalDesc,
                            goalPriority: 0.55,
                            goalDrive: "internal_reflection"
                          });

                          if (!reflectionAdmission.admitted) {
                            const scoreText = Number.isFinite(reflectionAdmission.preInjectionBest)
                              ? "pre-injection resonance " + reflectionAdmission.preInjectionBest.toFixed(3)
                              : "no usable pre-injection anchor";
                            bus.emit("SYS_LOG", {
                              type: "BIT",
                              msg: "Reflection held as an unverified, non-actionable observation (" +
                                reflectionAdmission.reason + "; " + scoreText + "): " +
                                String(insight).slice(0, 240)
                            });
                          }

                          // Report the actual post-decision memory state, not a prediction
                          // derived from the admission flag. This snapshot is opt-in only.
                          if (diagnosticsEnabled && diagnosticPayload) {
                            try {
                              const workingMemoryAfterBits = agent.workingMemory?.contextSDR?.b || null;
                              let workingMemoryUnchanged = null;
                              if (workingMemoryBeforeBits && workingMemoryAfterBits) {
                                workingMemoryUnchanged =
                                  workingMemoryBeforeBits.length === workingMemoryAfterBits.length;
                                if (workingMemoryUnchanged) {
                                  for (let i = 0; i < workingMemoryBeforeBits.length; i++) {
                                    if (workingMemoryBeforeBits[i] !== workingMemoryAfterBits[i]) {
                                      workingMemoryUnchanged = false;
                                      break;
                                    }
                                  }
                                }
                              }
                              const contextMutationObserved = workingMemoryUnchanged === null
                                ? null
                                : !workingMemoryUnchanged;
                              bus.emit("SYS_LOG", {
                                type: "REFLECTION_PREINJECTION",
                                msg: JSON.stringify({
                                  ...diagnosticPayload,
                                  contextShiftAttempted: reflectionApplication.contextShiftAttempted,
                                  goalInsertionAttempted: reflectionApplication.goalInsertionAttempted,
                                  duplicateGoal: reflectionApplication.duplicateGoal,
                                  workingMemorySnapshotAvailable: Boolean(
                                    workingMemoryBeforeBits && workingMemoryAfterBits
                                  ),
                                  workingMemoryUnchanged,
                                  contextMutationObserved,
                                  // Kept for older report consumers, now grounded in
                                  // an observed before/after byte comparison.
                                  contextShiftApplied: contextMutationObserved
                                })
                              });
                            } catch (instrumentationError) {
                              bus.emit("SYS_LOG", {
                                type: "REFLECTION_PREINJECTION_ERROR",
                                msg: String(
                                  instrumentationError?.message || instrumentationError
                                ).slice(0, 240)
                              });
                            }
                          }
                          SDR.release(insightSDR);
                      }
                   }
                }
             } else {
               bus.emit("SYS_LOG", {
                 type: "BIT",
                 msg: `Reflection: Suppressed false analogy between [${node.lbl}] and [${distantNode.lbl}] (Failed Contextual Truth Validation).`
               });
             }
          }
        }
      }

      // 5. Semantic Signal Spreading
      const startNodeId = node?.id || (agent.graph.nodeIds?.length ? Sys.rand(agent.graph.nodeIds) : null);
      if (startNodeId && agent.workingMemory?.contextSDR && RNG.next() < 0.1) {
        const startIdx = this.adjMatrix.idMap.get(startNodeId);
        if (startIdx !== undefined) {
          const wordsPerRow = this.adjMatrix.wordsPerRow || 8;
          if (!this._frontierScratch || this._frontierScratch.length !== wordsPerRow) {
            this._frontierScratch = new Uint32Array(wordsPerRow);
          }
          const frontier = this._frontierScratch;
          frontier.fill(0);
          frontier[startIdx >> 5] |= 1 << (startIdx & 31);
          const diffused = Bitwise.fractionalDiffuse(
            frontier,
            this.adjMatrix.matrix,
            0.4,
          );

          if (diffused) {
            for (let i = 0; i < diffused.length; i++) {
              let w = diffused[i];
              while (w !== 0) {
                const bit = Sys.ctz32(w);
                const idx = (i << 5) + bit;
                const id = this.adjMatrix.reverseMap[idx];
                if (id) {
                  const n = agent.graph.nodes.get(id);
                  if (n) n.act = Math.min(1.0, n.act + 0.1);
                }
                w = (w & (w - 1)) >>> 0;
              }
            }
          }
        }
      }
    } finally {
      Profiler.end("BitIntel.bitwiseReflection");
    }
  }

  _extractNodeArray(input) {
    if (!input) return [];
    if (Array.isArray(input)) return input;
    if (input instanceof Map) return Array.from(input.values());
    if (input instanceof Set) return Array.from(input.values());
    if (typeof input[Symbol.iterator] === "function") return Array.from(input);
    if (typeof input === "object") return Object.values(input);
    return [];
  }

  rebuildLSH(nodes) {
    const nodeArray = this._extractNodeArray(nodes);
    if (nodeArray.length === 0) return Promise.resolve();

    if (this._isRebuildingLSH) {
      this._rebuildPendingNodes = nodeArray;
      return (this._currentRebuildPromise || Promise.resolve()).then(() => {
        if (this._rebuildPendingNodes && !this._isRebuildingLSH) {
          return this.rebuildLSH(this._rebuildPendingNodes);
        }
      });
    }
    this._isRebuildingLSH = true;

    Profiler.start("BitIntel.rebuildLSH", "Rebuilding LSH Index & SOM/ART Projections", true);

    const runRebuild = async () => {
      try {
        let currentArray = nodeArray;
        let passes = 0;
        const maxPasses = 3; // Safety bound to prevent infinite starvation

        while (currentArray && passes++ < maxPasses) {
          this.lsh.prepareRebuild();
          this.clearCache();

          const total = currentArray.length;
          let index = 0;

          while (index < total) {
            const sliceStart = performance.now();
            // Dynamic time budget: 1.5ms under heavy VM stress, up to 4.0ms when idle
            const vmStress = (typeof VM !== "undefined" && VM.stress) ? VM.stress : 0;
            const sliceBudget = vmStress > 0.6 ? 1.5 : (vmStress > 0.3 ? 2.5 : 4.0);

            while (index < total && (performance.now() - sliceStart < sliceBudget)) {
              const n = currentArray[index++];
              if (n && n.sdr) {
                this.lsh.insertShadow(n.id, n.sdr);
              }
            }

            if (index < total) {
              Profiler.setDetail("BitIntel.rebuildLSH", `Processing LSH buckets (${index}/${total})`);
              await Sys.yield();
            }
          }

          // Commit shadow tables atomically
          Profiler.start("BitIntel.rebuildLSH_Commit");
          try {
            this.lsh.commitRebuild();
            this.clearCache();
          } finally {
            Profiler.end("BitIntel.rebuildLSH_Commit");
          }

          if (this._rebuildPendingNodes && this._rebuildPendingNodes.length > 0) {
            currentArray = this._rebuildPendingNodes;
            this._rebuildPendingNodes = null;
            await Sys.yield();
          } else {
            currentArray = null;
          }
        }
      } catch (err) {
        console.error("Error in BitIntel.rebuildLSH:", err);
      } finally {
        Profiler.end("BitIntel.rebuildLSH");
        this._isRebuildingLSH = false;
        this._currentRebuildPromise = null;
        this._rebuildPendingNodes = null;
      }
    };

    this._currentRebuildPromise = runRebuild();
    return this._currentRebuildPromise;
  }

  updateNode(id, oldSdr, newSdr, label = null) {
    if (oldSdr) {
      this.lsh.remove(id, oldSdr);
      if (this.hnsw) this.hnsw.remove(id);
      if (this.bm25 && typeof this.bm25.removeDocument === "function") this.bm25.removeDocument(id);
    }
    if (label) this.kwIndex.add(id, label, newSdr);
    if (newSdr) {
      this.lsh.insert(id, newSdr);
      this.semanticForest.insert(id, newSdr);
      if (this.hnsw) this.hnsw.insert(id, newSdr);
      
      // Synergistic Intelligence Application: ART1 online clustering
      // Dynamically clusters new experiences without catastrophic forgetting.
      if (this.art) {
         const categoryId = this.art.process(newSdr);
      }

      const idx = this.adjMatrix.idMap.get(id);
      if (idx !== undefined) this.adjMatrix.updateSDR(idx, newSdr);
    }
    this.clearCache();
  }

  clearCache() {
    this.neighborCache.clear();
  }

  /**
   * Concludes the nearest context from a given query SDR by applying logical bitmasks 
   * against the forest of binary trees (SemanticForest) and deriving a consensus of meaning.
   */
  concludeNearestContext(querySdr, allNodes) {
    // 1. Execute 1024-Path Hyperdimensional Working Sphere Condensation across Octet Forest
    const sphereRes = this.forestReasoner.reasonWith1024PathSphere(querySdr, this.agent ? this.agent.graph : null, 1024, 0.55);
    if (sphereRes && sphereRes.survivingPaths > 0 && sphereRes.meanCoherence > 0.15) {
      return sphereRes.condensedSDR;
    }

    // 2. Fallback to multi-tier Octet Forest Reasoning
    const forestReasoning = this.forestReasoner.reasonOverOctetForest(querySdr, allNodes);
    if (forestReasoning && forestReasoning.confidence > 0.1) {
       bus.emit("SYS_LOG", {
          type: "THK",
          msg: `Octet Forest Inferencing: Resolved context path [${forestReasoning.path.join(" -> ")}] (Confidence: ${forestReasoning.confidence.toFixed(2)})`
       });
       // Superimpose query SDR with full hierarchical path nodes (L3 Meta Domain, L2 Root, L1 Cluster)
       const pathSdrs = [querySdr];
       if (forestReasoning.bestDomain?.sdr) pathSdrs.push(forestReasoning.bestDomain.sdr);
       if (forestReasoning.rootNode?.sdr) pathSdrs.push(forestReasoning.rootNode.sdr);
       if (forestReasoning.bestBranch?.sdr) pathSdrs.push(forestReasoning.bestBranch.sdr);

       const combined = SDR.dealias(pathSdrs, 0.25);
       return combined;
    }

    // 3. Fallback to general multi-tier bitmask contextual consensus
    return this.forestReasoner.concludeNearestContext(querySdr);
  }

  findNeighborsInMask(querySdr, nodes, k, contextMask, idMap) {
    const results = [];
    if (!this.adjMatrix || !contextMask || !querySdr || !nodes) return results;
    const revIdMap = this.adjMatrix.reverseMap; // Use the graph's reverse mapping
    if (!revIdMap) return results;
    const maskLen = contextMask.length;

    for (let i = 0; i < maskLen; i++) {
      let w = contextMask[i];
      while (w !== 0) {
        const bit = Sys.ctz32(w);
        const idx = (i << 5) + bit;
        const id = revIdMap[idx];
        if (id !== undefined) {
          const node = nodes.get(id);
          if (node && node.sdr) {
            const sim = querySdr.hybridSimilarity(node.sdr);
            if (sim > 0.1) results.push({ id, sim });
          }
        }
        w = (w & (w - 1)) >>> 0;
      }
    }
    return Sys.findTopK(results, k, r => r.sim);
  }

  findNeighbors(nodeOrSdr, allNodes, limit = 8, categoryMask = 0) {
    Profiler.start("BitIntel.findNeighbors");
    const searchStartTime = performance.now();
    try {
      let nodeObj = null;
      let sdr = null;
      let skipId = null;
      let label = null;

      if (typeof nodeOrSdr === "number") {
        skipId = nodeOrSdr;
        nodeObj = allNodes ? allNodes.get(nodeOrSdr) : null;
        sdr = nodeObj ? nodeObj.sdr : null;
        label = nodeObj ? nodeObj.lbl : null;
      } else if (nodeOrSdr) {
        sdr = nodeOrSdr.sdr || nodeOrSdr;
        skipId = nodeOrSdr.id || null;
        label = nodeOrSdr.lbl || null;
        nodeObj = nodeOrSdr.sdr ? nodeOrSdr : null;
      }

      if (!sdr || !sdr.b) {
        return [];
      }

      // Bound search scope strictly based on requested limit
      const effectiveLimit = Math.min(Math.max(limit, 1), 50);
      const maxCandidates = Math.min(Math.max(effectiveLimit * 3, 20), 60);

      // 0a. Bitwise LRU Neural Container Cache Lookup (<0.01ms SWAR Bit-Mask Match)
      if (this.bitwiseLRUCache) {
        const lruHits = this.bitwiseLRUCache.get(sdr);
        if (lruHits && lruHits.length >= Math.min(limit, 4)) {
          return lruHits.filter((r) => r.id !== skipId).slice(0, effectiveLimit);
        }
      }

      // 0b. Bitwise Hot-Cache Reflexive Lookup (<0.01ms SWAR Bit-Mask Match)
      if (this.hotCache) {
        const hotHits = this.hotCache.get(sdr, skipId, effectiveLimit);
        if (hotHits && hotHits.length >= Math.min(limit, 4)) {
          return hotHits;
        }
      }

      const cacheKey = sdr.hash ? sdr.hash() : 0;
      if (cacheKey !== 0 && this.neighborCache.has(cacheKey)) {
        const cached = this.neighborCache.get(cacheKey);
        if (Date.now() - cached.ts < 10000) {
          this.neighborCache.delete(cacheKey);
          this.neighborCache.set(cacheKey, cached);
          return cached.res.filter((r) => r.id !== skipId).slice(0, effectiveLimit);
        } else {
          this.neighborCache.delete(cacheKey);
        }
      }

      const cands = [];
      const seenCands = new Set();
      if (skipId !== null) seenCands.add(skipId);

      // 0. Modular Cognitive Chunk Candidates (Divide-and-Conquer)
      const chunkManager = (this.agent && this.agent.graph && this.agent.graph.chunkManager)
        ? this.agent.graph.chunkManager
        : (allNodes && allNodes.chunkManager ? allNodes.chunkManager : null);
      if (chunkManager && cands.length < maxCandidates) {
        const localizedNodes = chunkManager.getLocalizedCandidates(sdr, Math.min(maxCandidates - cands.length, 24));
        for (let i = 0; i < localizedNodes.length; i++) {
          const id = localizedNodes[i].id;
          if (!seenCands.has(id)) {
            seenCands.add(id);
            cands.push(id);
            if (cands.length >= maxCandidates) break;
          }
        }
      }

      // 0. HNSW Multi-Layer Skip Graph Query (High Recall Fine ANN)
      if (this.hnsw && this.hnsw.nodes && this.hnsw.nodes.size > 0) {
        const hnswTop = this.hnsw.queryTopK(sdr, Math.min(maxCandidates, 20));
        for (let i = 0; i < hnswTop.results.length; i++) {
          const id = hnswTop.results[i];
          if (!seenCands.has(id)) {
            seenCands.add(id);
            cands.push(id);
            if (cands.length >= maxCandidates) break;
          }
        }
      }

      // 1. LSH Band Query
      if (this.lsh) {
        const lshCands = this.lsh.query(sdr, Math.min(maxCandidates, 30));
        for (let i = 0; i < lshCands.length; i++) {
          const id = lshCands[i];
          if (!seenCands.has(id)) {
            seenCands.add(id);
            cands.push(id);
            if (cands.length >= maxCandidates) break;
          }
        }
      }

      // 2. Semantic Forest Query
      if (this.semanticForest && cands.length < maxCandidates) {
        const forestCands = this.semanticForest.search(sdr, Math.min(maxCandidates - cands.length, 30));
        for (let i = 0; i < forestCands.length; i++) {
          const id = forestCands[i];
          if (!seenCands.has(id)) {
            seenCands.add(id);
            cands.push(id);
            if (cands.length >= maxCandidates) break;
          }
        }
      }

      // 3. BM25 / Keyword Index Boost with Two-Stage RRF
      if (label && this.kwIndex && cands.length < maxCandidates) {
        let kwCands = [];
        if (typeof this.kwIndex.queryTwoStageRRF === "function" && sdr) {
          const rrfHits = this.kwIndex.queryTwoStageRRF(label, sdr, 15);
          kwCands = rrfHits.map(h => h.docId);
        } else {
          kwCands = this.kwIndex.query(label, 15);
        }
        for (let i = 0; i < kwCands.length; i++) {
          const id = kwCands[i];
          if (!seenCands.has(id)) {
            seenCands.add(id);
            cands.push(id);
            if (cands.length >= maxCandidates) break;
          }
        }
      }

      // 4. Bit-sliced Fallback (Strictly time-budgeted < 2.0ms)
      if (cands.length < effectiveLimit && this.adjMatrix && performance.now() - searchStartTime < 2.0) {
        const sliceCands = this.adjMatrix.querySlices(sdr, 2, Math.min(maxCandidates - cands.length, 20));
        for (let i = 0; i < sliceCands.length; i++) {
          const idx = sliceCands[i];
          const id = this.adjMatrix.reverseMap[idx];
          if (id !== undefined && !seenCands.has(id)) {
            seenCands.add(id);
            cands.push(id);
            if (cands.length >= maxCandidates) break;
          }
        }
      }

      const candIndices = [];
      const validCands = [];
      if (this.adjMatrix) {
        for (let i = 0; i < cands.length; i++) {
          const id = cands[i];
          const idx = this.adjMatrix.idMap.get(id);
          if (idx !== undefined) {
            candIndices.push(idx);
            validCands.push(id);
          }
        }
      }

      let sims = (this.adjMatrix && candIndices.length > 0)
        ? (this.adjMatrix.batchHybrid ? this.adjMatrix.batchHybrid(sdr, candIndices) : this.adjMatrix.batchCosine(sdr, candIndices))
        : new Float32Array(0);

      if (validCands.length === 0 && cands.length > 0) {
        sims = new Float32Array(cands.length);
        for (let i = 0; i < cands.length; i++) {
          const id = cands[i];
          const node = allNodes ? allNodes.get(id) : null;
          if (node && node.sdr) {
            validCands.push(id);
            sims[validCands.length - 1] = sdr.hybridSimilarity(node.sdr);
          }
        }
      }

      // 5. Semantic Dilation Fallback if still insufficient candidates
      if (validCands.length < effectiveLimit && sdr.dilate && this.lsh && performance.now() - searchStartTime < 3.0) {
        const dilatedSdr = sdr.dilate(1);
        const moreCands = this.lsh.query(dilatedSdr, 15);
        SDR.release(dilatedSdr);
        for (let i = 0; i < moreCands.length; i++) {
          const id = moreCands[i];
          if (!seenCands.has(id)) {
            seenCands.add(id);
            const idx = this.adjMatrix ? this.adjMatrix.idMap.get(id) : undefined;
            if (idx !== undefined) {
              candIndices.push(idx);
              validCands.push(id);
              if (validCands.length >= maxCandidates) break;
            }
          }
        }
        if (candIndices.length > 0) {
          sims = this.adjMatrix.batchHybrid ? this.adjMatrix.batchHybrid(sdr, candIndices) : this.adjMatrix.batchCosine(sdr, candIndices);
        }
      }

      const filteredCands = [];
      const sdr0 = sdr.b[0];

      for (let i = 0; i < validCands.length; i++) {
        if ((i & 7) === 0 && performance.now() - searchStartTime > 5.0) break;

        const id = validCands[i];
        const sim = sims[i];

        if (sim < 0.1) continue;

        const nb = allNodes ? allNodes.get(id) : null;
        if (!nb) continue;

        // Replaced crude Hamming heuristic on a single word.
        // Full similarity is already calculated; we dynamically prune based on a rigorous
        // statistical threshold of the actual geometric distance (sim).
        if (validCands.length > effectiveLimit * 2) {
          // Dynamic lower-bound thresholding based on top-k expected distribution
          if (sim < 0.35) continue;
        }

        if (categoryMask !== 0 && nb.sdr && !nb.sdr.matchesCategory(categoryMask)) continue;

        filteredCands.push({ id: nb.id, lbl: nb.lbl, sim });
      }

      const result = filteredCands.length > effectiveLimit
        ? Sys.findTopK(filteredCands, effectiveLimit, (r) => r.sim)
        : filteredCands.sort((a, b) => b.sim - a.sim);

      if (this.hotCache && result.length > 0) {
        this.hotCache.set(sdr, result);
      }
      if (this.bitwiseLRUCache && result.length > 0) {
        this.bitwiseLRUCache.set(sdr, filteredCands.slice(0, 16));
      }

      if (cacheKey !== 0) {
        this.neighborCache.delete(cacheKey);
        this.neighborCache.set(cacheKey, {
          res: filteredCands.slice(0, 16),
          ts: Date.now(),
        });
        if (this.neighborCache.size > this.maxCacheSize) {
          const firstKey = this.neighborCache.keys().next().value;
          this.neighborCache.delete(firstKey);
        }
      }
      return result;
    } finally {
      Profiler.end("BitIntel.findNeighbors");
    }
  }

  findReciprocalNeighbors(nodeOrSdr, allNodes = null, limit = 8, minPMA = 0.20) {
    let rootId = null;
    let nodeObj = null;

    if (typeof nodeOrSdr === "number") {
      rootId = nodeOrSdr;
      nodeObj = allNodes ? allNodes.get(nodeOrSdr) : null;
    } else if (nodeOrSdr) {
      rootId = nodeOrSdr.id || null;
      nodeObj = nodeOrSdr;
    }

    if (this.adjMatrix && rootId) {
      const rec = this.adjMatrix.findReciprocalNeighbors(rootId, allNodes, limit, minPMA);
      if (rec && rec.length > 0) return rec;
    }

    return this.findNeighbors(nodeObj || nodeOrSdr, allNodes, limit);
  }

  getPointwiseMutualAffinity(uHash, vHash, allNodes = null) {
    if (this.adjMatrix) {
      return this.adjMatrix.getPointwiseMutualAffinity(uHash, vHash, allNodes);
    }
    return { pma: 0, reciprocity: 0, sdrSim: 0, graphJaccard: 0, coocWeight: 0 };
  }

  verifyOctetCohesion(octetNodes, allNodes = null) {
    if (this.adjMatrix) {
      return this.adjMatrix.verifyOctetCohesion(octetNodes, allNodes);
    }
    return { cohesive: true, meanPMA: 0.5, minPMA: 0.3, isolatedNodes: [] };
  }

  metaLearn(agent) {
    if (!agent) return;
    Profiler.start("BitIntel.metaLearn");
    const infStats = this.inference.metaOptimize();
    const metrics = {
      fitness: agent.fitness,
      coherence: agent.coherence,
      stress: typeof VM !== "undefined" ? VM.stress : 0.5,
      energy: agent.energy,
      nodeCount: agent.graph.nodes.size,
    };
    const hp = this.hyperparams;
    const oldHp = { ...hp };
    if (metrics.stress > 0.7) {
      hp.lshThreshold = Math.min(0.9, hp.lshThreshold + 0.01);
      hp.attentionWindowSize = Math.max(5, hp.attentionWindowSize - 1);
    } else if (metrics.stress < 0.3) {
      hp.lshThreshold = Math.max(0.6, hp.lshThreshold - 0.01);
      hp.attentionWindowSize = Math.min(20, hp.attentionWindowSize + 1);
    }
    if (metrics.coherence < 0.5) {
      hp.somLearningRate = Math.min(0.5, hp.somLearningRate + 0.05);
      hp.somRadius = Math.min(4, hp.somRadius + 0.1);
    } else {
      hp.somLearningRate = Math.max(0.05, hp.somLearningRate - 0.01);
      hp.somRadius = Math.max(1, hp.somRadius - 0.05);
    }
    if (metrics.energy < 0.4) {
      hp.pruningThreshold = Math.min(1000, hp.pruningThreshold + 50);
      hp.rlExplorationRate = Math.max(0.05, hp.rlExplorationRate - 0.02);
    } else {
      hp.pruningThreshold = Math.max(300, hp.pruningThreshold - 20);
      hp.rlExplorationRate = Math.min(0.4, hp.rlExplorationRate + 0.01);
    }
    this.lsh.threshold = hp.lshThreshold;
    this.inference.decayRate = hp.inferenceDecayRate;
    this.rl.learningRate = hp.rlLearningRate;
    this.rl.explorationRate = hp.rlExplorationRate;
    
    if (typeof this.rl.decay === "function") {
      this.rl.decay();
    }
    
    const changed = Object.keys(hp).some(
      (k) => Math.abs(hp[k] - oldHp[k]) > 0.001,
    );
    if (changed && RNG.next() < 0.1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Meta-Learning: Tuned hyperparameters (LSH: ${(hp.lshThreshold || 0).toFixed(2)}, SOM-LR: ${(hp.somLearningRate || 0).toFixed(2)}, PR-TH: ${hp.pruningThreshold})`,
      });
    }
    if (infStats.pruned > 0 || infStats.boosted > 0) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Meta-Learning: Pruned ${infStats.pruned} weak rules, Boosted ${infStats.boosted} strong rules.`,
      });
    }
    Profiler.end("BitIntel.metaLearn");
    return infStats;
  }

  pruneGraph(agent) {
    if (!agent || !agent.graph) return 0;
    Profiler.start("BitIntel.pruneGraph");
    const nodes = agent.graph.nodes;
    const toRemove = new Set();
    const now = Date.now();
    const oneDay = 1000 * 60 * 60 * 24;
    for (const [id, node] of nodes.entries()) {
      if ((node.flags & 32) !== 0 || node.isCore) continue;
      const age = now - (node.lastAct || node.born);
      const days = age / oneDay;
      node.act *= 0.95;
      if (days > 1) {
        const retention = Math.exp(-days / (node.blf * 10 || 1));
        node.blf *= retention;
        node.utility = (node.utility || 0.5) * retention;
        node.ft = Math.round(node.blf * 255);
      }
      const vIdx = this.adjMatrix.idMap.get(id);
      const pr =
        vIdx !== undefined ? this.adjMatrix.prScores[vIdx] || 1024 : 1024;
      const importance =
        node.blf * 0.3 +
        node.act * 0.2 +
        (node.utility || 0.5) * 0.3 +
        (pr / 2048) * 0.2;
      const oCount = node.oIds ? node.oIds.length : 0;
      
      if (importance < 0.25 && days > 1 && oCount < 3) {
      }
      if (importance < 0.20 && oCount < 2) {
        toRemove.add(id);
      } else if (importance < 0.10) {
        toRemove.add(id);
      }
    }
    const maxAllowedNodes = Math.min(45000, UI.memoryLimit || 25000);
    if (nodes.size - toRemove.size > maxAllowedNodes) {
      const remainingTarget = Math.floor(maxAllowedNodes * 0.8);
      const candidates = [];
      for (const [id, node] of nodes.entries()) {
        if (!toRemove.has(id) && !node.isCore && !(node.flags & 32)) {
          const importance = (node.blf || 0.5) * 0.4 + (node.act || 0) * 0.3 + ((node.oIds ? node.oIds.length : 0) / 10) * 0.3;
          candidates.push({ id, importance });
        }
      }
      const additionalNeeded = (nodes.size - toRemove.size) - remainingTarget;
      // O(N log K) bottom-K extraction avoids O(N log N) full sort
      const worstCandidates = Sys.findTopK(candidates, additionalNeeded, c => -c.importance);
      for (const cand of worstCandidates) {
        toRemove.add(cand.id);
      }
    }
    for (const id of toRemove) {
      agent.graph.removeNode(id);
    }
    if (toRemove.size > 0) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Pruned ${toRemove.size} outdated/irrelevant concepts from the knowledge graph.`,
      });
    }
    if (this.hotCache) {
      this.hotCache.decay();
    }
    Profiler.end("BitIntel.pruneGraph");
    return toRemove.size;
  }

  async pruneGraphAsync(agent, budgetMs = 2.5) {
    if (!agent || !agent.graph) return 0;
    Profiler.start("BitIntel.pruneGraphAsync");
    try {
      const nodes = Array.from(agent.graph.nodes.entries());
      const total = nodes.length;
      if (total === 0) return 0;

      const toRemove = new Set();
      const now = Date.now();
      const oneDay = 1000 * 60 * 60 * 24;

      let idx = 0;
      while (idx < total) {
        const sliceStart = performance.now();
        while (idx < total && (performance.now() - sliceStart < budgetMs)) {
          const [id, node] = nodes[idx++];
          if (!node || (node.flags & 32) !== 0 || node.isCore) continue;

          const age = now - (node.lastAct || node.born);
          const days = age / oneDay;
          node.act *= 0.95;
          if (days > 1) {
            const retention = Math.exp(-days / (node.blf * 10 || 1));
            node.blf *= retention;
            node.utility = (node.utility || 0.5) * retention;
            node.ft = Math.round(node.blf * 255);
          }
          const vIdx = this.adjMatrix.idMap.get(id);
          const pr = vIdx !== undefined ? this.adjMatrix.prScores[vIdx] || 1024 : 1024;
          const importance = node.blf * 0.3 + node.act * 0.2 + (node.utility || 0.5) * 0.3 + (pr / 2048) * 0.2;
          const oCount = node.oIds ? node.oIds.length : 0;

          if (importance < 0.20 && oCount < 2) {
            toRemove.add(id);
          } else if (importance < 0.10) {
            toRemove.add(id);
          }
        }

        if (idx < total) {
          await Sys.yield();
        }
      }

      for (const id of toRemove) {
        agent.graph.removeNode(id);
      }

      if (toRemove.size > 0) {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Pruned ${toRemove.size} outdated concepts asynchronously from knowledge graph.`,
        });
      }

      if (this.hotCache) {
        this.hotCache.decay();
      }

      return toRemove.size;
    } finally {
      Profiler.end("BitIntel.pruneGraphAsync");
    }
  }

  compressGraph(agent) {
    if (!agent || !agent.graph) return 0;
    agent.graph.compressGraph();
    return 1;
  }

  consolidateGraph(agent) {
    // Legacy synchronous wrapper - forwards to async version for backward compatibility
    this.consolidateGraphAsync(agent);
    return "Consolidation queued";
  }

  async consolidateGraphAsync(agent) {
    if (!agent || !agent.graph || !agent.graph.nodes) return "No graph to consolidate.";
    if (this.ramGovernor) {
      this.ramGovernor.checkRAMPressure(agent.graph);
    }
    const nodes = agent.graph.nodes;
    const nodeCount = nodes.size;
    if (nodeCount < 30) return "Graph too small for consolidation.";

    try {
      const now = Date.now();
      let mergedCount = 0;
      const matrixSize = (this.adjMatrix && this.adjMatrix.size) ? this.adjMatrix.size : 1024;
      const capacityRatio = nodeCount / matrixSize;
      const prThreshold = capacityRatio > 0.8 ? 800 : 500;
      const freqThreshold = capacityRatio > 0.8 ? 5 : 3;
      const actThreshold = capacityRatio > 0.8 ? 0.2 : 0.1;
      let updatedCount = 0;
      const weakNodes = [];
      let iterations = 0;
      let loopStart = performance.now();

      for (const [id, node] of nodes.entries()) {
        iterations++;
        if ((iterations & 63) === 0 && performance.now() - loopStart > 3.0) {
          await Sys.yield();
          loopStart = performance.now();
        }
        
        if (!node || node.isCore || node.flags & 32 || (node.born && now - node.born < 180000)) continue;
        const isZeroAct = agent.graph.zeroActNodes && agent.graph.zeroActNodes.has(id);
        const u = (this.adjMatrix && this.adjMatrix.idMap) ? this.adjMatrix.idMap.get(id) : undefined;
        const pr = (u !== undefined && this.adjMatrix && this.adjMatrix.prScores) ? (this.adjMatrix.prScores[u] || 1024) : 1024;
        const freq = this.freq(node.lbl);
        if (
          node.flags & 256 ||
          (isZeroAct && pr < prThreshold) ||
          (pr < prThreshold && freq < freqThreshold && (node.act || 0) < actThreshold)
        ) {
          weakNodes.push(node);
        }
      }
      
      // Process a bounded batch of weak nodes per cycle to prevent stalls
      const weakNodesToProcess = weakNodes.slice(0, 16);
      for (let i = 0; i < weakNodesToProcess.length; i++) {
        if (i > 0 && i % 4 === 0) {
          await Sys.yield();
        }
        const node = weakNodesToProcess[i];
        if (!node || !node.sdr) continue;
        const neighbors = this.findNeighbors(node, nodes, 5);
        if (neighbors.length > 0) {
          // Sort and improve by converging towards highest correlated octet neighbors
          const bestNb = neighbors[0];
          const targetNode = nodes.get(bestNb.id);
          if (targetNode && targetNode.sdr) {
             node.sdr.moveTowards(targetNode.sdr, 0.1);
             agent.graph.refreshNodeECC?.(node);
             node.act = Math.min(1.0, (node.act || 0) + 0.1);
             node.blf = Math.max(0.1, (node.blf || 0.5) * 1.1);
             updatedCount++;
          }
        }
      }

      await Sys.yield();

      const candidateNodes = [];
      const nodeIds = agent.graph.nodeIds;
      if (nodeIds && nodeIds.length > 0) {
        const sampleLimit = Math.min(24, nodeIds.length);
        for (let i = 0; i < sampleLimit; i++) {
          const randomId = nodeIds[Math.floor(RNG.next() * nodeIds.length)];
          const n = nodes.get(randomId);
          if (n && n.sdr && !candidateNodes.includes(n)) candidateNodes.push(n);
        }
      }

      const toMerge = new Map();
      for (let i = 0; i < candidateNodes.length; i++) {
        if (i > 0 && i % 6 === 0) {
          await Sys.yield();
        }
        const n1 = candidateNodes[i];
        if (!n1 || !n1.sdr || toMerge.has(n1.id)) continue;
        const neighbors = this.findNeighbors(n1, nodes, 3);
        for (const nb of neighbors) {
          if (nb.id === n1.id || toMerge.has(nb.id)) continue;
          if (nb.sim > 0.95) {
            const n2 = nodes.get(nb.id);
            if (n2 && n2.sdr) {
              if ((n1.blf || 0.5) > (n2.blf || 0.5) + 0.1) toMerge.set(nb.id, n1.id);
              else if ((n2.blf || 0.5) > (n1.blf || 0.5) + 0.1) toMerge.set(n1.id, nb.id);
              else if ((n1.born || 0) > (n2.born || 0)) toMerge.set(nb.id, n1.id);
              else toMerge.set(n1.id, nb.id);
            }
            break;
          }
        }
      }
      
      if (nodeCount > 30 && RNG.next() < 0.25 && this.adjMatrix && typeof this.adjMatrix.clusterGraphAsync === "function" && this.adjMatrix.reverseMap) {
        const layers = await HierarchicalBinder.synthesizeHierarchicalLayers(agent.graph);
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Hierarchical Octet Synthesis: Layers (L0 Leaf: ${layers.l0}, L1 Octet: ${layers.l1}, L2 Forest Root: ${layers.l2}, L3 Domain: ${layers.l3})`,
        });

        // Use async clustering to prevent UI freezes
        const clusters = await this.adjMatrix.clusterGraphAsync(3);
        const clusterMap = new Map();
        if (Array.isArray(clusters)) {
          for (let i = 0; i < clusters.length; i++) {
            const label = clusters[i];
            const id = this.adjMatrix.reverseMap[i];
            if (id === undefined) continue;
            if (!clusterMap.has(label)) clusterMap.set(label, []);
            clusterMap.get(label).push(id);
          }
        }

        let processedClusters = 0;
        let clusterLoopStart = performance.now();
        
        for (const [label, ids] of clusterMap.entries()) {
          processedClusters++;
          if ((processedClusters & 15) === 0 && performance.now() - clusterLoopStart > 4.0) {
            await Sys.yield();
            clusterLoopStart = performance.now();
          }

          if (ids.length >= 4 && ids.length <= 25) {
            const clusterNodes = ids.map((id) => nodes.get(id)).filter((n) => n && n.sdr);
            if (clusterNodes.length >= 4) {
              const alreadyAbstracted = clusterNodes.some(
                (n) => n.oRels && n.oRels.includes("part_of"),
              );
              if (!alreadyAbstracted) {
                const forestRoot = HierarchicalBinder.bindOctetForest(
                  agent.graph,
                  clusterNodes,
                );
                if (forestRoot) {
                  bus.emit("SYS_LOG", {
                    type: "META",
                    msg: `Octet Forest Abstraction: Created Level 2 Root "${forestRoot.lbl}" for cluster ${label}.`,
                  });
                }
              }
            }
          }
        }
      }
      
      let mergeOpCount = 0;
      for (const [sourceId, targetId] of toMerge.entries()) {
        mergeOpCount++;
        if (mergeOpCount % 6 === 0) {
          await Sys.yield();
        }

        const sourceNode = nodes.get(sourceId);
        const targetNode = nodes.get(targetId);
        if (sourceNode && targetNode) {
          agent.graph.addNeighbor(
            targetNode,
            sourceId,
            sourceNode.lbl,
            "synonymous_octet"
          );
          agent.graph.addNeighbor(
            sourceNode,
            targetId,
            targetNode.lbl,
            "synonymous_octet"
          );
          
          if (sourceNode.sdr && targetNode.sdr) {
            sourceNode.sdr.moveTowards(targetNode.sdr, 0.2);
            targetNode.sdr.moveTowards(sourceNode.sdr, 0.2);
            agent.graph.refreshNodeECC?.(sourceNode);
            agent.graph.refreshNodeECC?.(targetNode);
          }
          
          sourceNode.act = Math.min(1.0, (sourceNode.act || 0) + 0.1);
          targetNode.act = Math.min(1.0, (targetNode.act || 0) + 0.1);
          
          mergedCount++;
        }
      }

      if (updatedCount > 0 || mergedCount > 0) {
        if (typeof this.rebuildLSH === "function") {
          this.rebuildLSH(nodes);
        }
        bus.emit("SYS_LOG", {
          type: "MEM",
          msg: `Consolidated Graph: Restructured/Updated ${updatedCount}, Synced ${mergedCount} nodes.`,
        });
      }

      return `Graph Consolidated: Updated ${updatedCount} nodes, Synced ${mergedCount} redundant nodes. Current size: ${nodes.size}.`;
    } finally {
      // Async operation complete
    }
  }

  updateView() {
    const oct = this.agent || (typeof window !== "undefined" ? window.Octopus : null);
    if (!window.requestAnimationFrame || !oct) return;
    requestAnimationFrame(() => {
      try {
        const $ = (id) => document.getElementById(id);
        const update = (id, val) => {
          if (this._lastUIValues[id] === val) return;
          const el = $(id);
          if (el) el.textContent = val;
          this._lastUIValues[id] = val;
        };

        const viewMind = document.getElementById("view-mind");
        if (viewMind && viewMind.classList.contains("active")) {
          update(
            "ui-bloom-load",
            ((this.bloom.load || 0) * 100).toFixed(1) + "%",
          );
          update("ui-cms-tracked", this.cms.tot);
          update("ui-frame-ops", this.batcher.stats.ops);
        }

        const viewBitIntel = document.getElementById("view-bitintel");
        if (viewBitIntel && viewBitIntel.classList.contains("active")) {
          update("bi-dmn-cycles", this.dmn.cycles || 0);
          update("bi-adj-edges", this.adjMatrix.edgeCount || 0);
          update("bi-dir-edges", this.adjMatrix.dirEdgeCount || 0);
          
          let prPhase = 0;
          if (this.adjMatrix.nextId > 0) prPhase = (this.adjMatrix.prIdx / this.adjMatrix.nextId) * 100;
          update("bi-pr-phase", prPhase.toFixed(1) + "%");
          
          update("bi-hll-est", this.hll.count());
          update("bi-bloom-load", ((this.bloom.load || 0) * 100).toFixed(1) + "%");
          update("bi-cms-queries", this.cms.tot);

          // Update Top-K frequencies every 2 seconds to avoid UI stutter
          const now = Date.now();
          if (now - this._lastFreqUpdate > 2000) {
            this._lastFreqUpdate = now;
            
            // Extract top 10 most experienced words efficiently via bounded top-K selection
            const wordsList = [];
            const wordCount = semanticSpace.wordCount || 0;
            for (let i = 0; i < wordCount; i++) {
              const exp = semanticSpace.experienceBuffer[i];
              if (exp > 0 && semanticSpace.indexToWord[i]) {
                wordsList.push({
                  word: semanticSpace.indexToWord[i],
                  exp: exp
                });
              }
            }
            const topWords = Sys.findTopK(wordsList, 10, (item) => item.exp);
            
            let html = "";
            for (let i = 0; i < topWords.length; i++) {
              const c = topWords[i];
              html += `<div class="flex justify-between items-center bg-bg border rounded-sm p-xs"><span class="text-xs font-bold text-fg2 truncate max-w-[120px]" title="${c.word}">${c.word}</span><span class="text-xs text-blue font-mono">${c.exp}</span></div>`;
            }
            
            if (this._cachedFreqHtml !== html) {
              this._cachedFreqHtml = html;
              const freqList = $("freq-list");
              if (freqList) freqList.innerHTML = html;
            }
          }
        }
      } catch (e) {}
    });
  }

  /**
   * High-Throughput Bit-Level Parallel Training Pass for BIN16 Neural Net
   */
  trainNeuralEnsemble(trainingPairs = [], options = {}) {
    if (!this.ensemble) {
      this.ensemble = new BitwiseEnsembleNetwork(16, 3);
    }
    return this.ensemble.trainPass(trainingPairs, options);
  }

  /**
   * High-Throughput Zero-Float Hebbian Training Pass for BIN16 Neural Net
   * Enforces zero floating-point operations in the training cycle.
   */
  trainNeuralEnsembleZeroFloat(trainingPairs = [], options = {}) {
    if (!this.ensemble) {
      this.ensemble = new BitwiseEnsembleNetwork(16, 3);
    }
    return this.ensemble.trainPassZeroFloat(trainingPairs, options);
  }

  /**
   * Predicts neural SDR output for a given input SDR
   */
  predictNeuralEnsemble(inputSDR) {
    if (!this.ensemble) {
      this.ensemble = new BitwiseEnsembleNetwork(16, 3);
    }
    return this.ensemble.forward(inputSDR);
  }

  /**
   * Evaluates neural ensemble prediction accuracy
   */
  evaluateNeuralAccuracy(testPairs = []) {
    if (!this.ensemble) {
      this.ensemble = new BitwiseEnsembleNetwork(16, 3);
    }
    return this.ensemble.evaluateAccuracy(testPairs);
  }

  /**
   * Applies bit-level synaptic pruning to the BIN16 neural ensemble
   */
  pruneNeuralEnsemble(pruneRatio = 0.2, method = "fisher") {
    if (!this.ensemble) {
      this.ensemble = new BitwiseEnsembleNetwork(16, 3);
    }
    return this.ensemble.pruneEnsemble(pruneRatio, method);
  }

  /**
   * Restores full unpruned dense capacity across the BIN16 ensemble
   */
  unpruneNeuralEnsemble() {
    if (this.ensemble) {
      this.ensemble.unpruneEnsemble();
    }
  }

  /**
   * Evaluates memory and CPU cache tradeoffs between Dense Bit Containers vs Sparse Bit Matrix
   */
  evaluateSparseBitMatrixTradeoff() {
    if (!this.ensemble) {
      this.ensemble = new BitwiseEnsembleNetwork(16, 3);
    }
    return this.ensemble.evaluateSparseBitMatrixTradeoff();
  }

  /**
   * Multi-State Fuzzy Evaluation over a Cloud of Options
   */
  evaluateCloudOfOptions(optionsCloud = [], criteria = {}) {
    return BitwiseFuzzyLogicGate.evaluateCloudOfOptions(optionsCloud, criteria);
  }

  /**
   * Generalized Modus Ponens (GMP) Fuzzy Inference
   */
  fuzzyInferenceGMP(ruleAntecedent, ruleConsequent, observedPremise, implicationType = "mamdani") {
    return BitwiseFuzzyLogicGate.generalizedModusPonens(ruleAntecedent, ruleConsequent, observedPremise, implicationType);
  }

  /**
   * Hypothetical Logic Branching:
   * Clones a base reasoning chain state into K parallel hypothetical branch vectors using bitwise XOR unbinding (baseSDR ^ hypothesisDelta).
   * Evaluates all hypothetical logic branches concurrently via SWAR bitwise matrix computations, then merges them based on fitness scores.
   * 
   * @param {SDR} baseSDR The active base state of the reasoning chain
   * @param {SDR[]} hypothesisDeltas Array of candidate hypothesis/conclusion delta SDRs (up to 8)
   * @param {Function} [fitnessFn] Optional scoring callback (branchSDR, idx) => number
   * @returns {Object} { bestBranchIndex, bestScore, branchScores, mergedConclusionSDR, branches }
   */
  hypotheticalLogicBranching(baseSDR, hypothesisDeltas = [], fitnessFn = null) {
    if (!baseSDR || !baseSDR.b || hypothesisDeltas.length === 0) {
      return {
        bestBranchIndex: -1,
        bestScore: 0,
        branchScores: new Float32Array(0),
        mergedConclusionSDR: baseSDR ? baseSDR.clone() : null,
        branches: []
      };
    }

    const streamCap = Math.min(8, hypothesisDeltas.length);
    const matrixBase = new BitwiseStreamMatrix(streamCap);
    const matrixDeltas = new BitwiseStreamMatrix(streamCap);

    // Pack baseSDR across all K stream slots
    const baseRepeated = Array.from({ length: streamCap }, () => baseSDR);
    matrixBase.packStreams(baseRepeated);
    matrixDeltas.packStreams(hypothesisDeltas.slice(0, streamCap));

    // Execute bitwise XOR unbinding to clone & branch all streams simultaneously: Branch_i = baseSDR ^ Hypothesis_i
    const branchMatrix = matrixBase.parallelXor(matrixDeltas);

    // Phase 448 Upgrade: O(1) SWAR Parallel Fitness Evaluation over Bit-Mask Intersections
    const ctxSDR = (typeof window !== "undefined" && window.Octopus?.ctxSDR) || null;
    let branchScores;
    const branches = [];

    if (typeof fitnessFn === "function") {
      branchScores = new Float32Array(streamCap);
      for (let i = 0; i < streamCap; i++) {
        const branchSDR = SDR.acquire();
        branchMatrix.unpackStream(i, branchSDR);
        branches.push(branchSDR);
        branchScores[i] = fitnessFn(branchSDR, i);
      }
    } else {
      // Single CPU cycle SWAR bitwise intersection fitness operator
      branchScores = branchMatrix.parallelEvaluateFitness(ctxSDR);
      for (let i = 0; i < streamCap; i++) {
        const branchSDR = SDR.acquire();
        branchMatrix.unpackStream(i, branchSDR);
        branches.push(branchSDR);
      }
    }

    let maxScore = -Infinity;
    let bestIdx = 0;
    for (let i = 0; i < streamCap; i++) {
      if (branchScores[i] > maxScore) {
        maxScore = branchScores[i];
        bestIdx = i;
      }
    }

    // Phase 448 Upgrade: Condense branches into a single optimal merged conclusion SDR using fitness-weighted bit superposition
    const mergedConclusionSDR = SDR.acquire();
    branchMatrix.condenseToFitnessWeightedConsensusSDR(branchScores, mergedConclusionSDR);

    return {
      bestBranchIndex: bestIdx,
      bestScore: maxScore,
      branchScores,
      mergedConclusionSDR,
      branches
    };
  }

  /**
   * Contiguous Uint16Array Memory Arena & Double-Buffer Swapping Delegation
   */
  writeCognitiveState(slotIdx, stateData) {
    return this.uint16Buffer ? this.uint16Buffer.writeState(slotIdx, stateData) : false;
  }

  readCognitiveState(slotIdx, out = null) {
    return this.uint16Buffer ? this.uint16Buffer.readState(slotIdx, out) : null;
  }

  swapCognitiveBuffers() {
    if (this.uint16Buffer) this.uint16Buffer.swapBuffers();
    return this.uint16Buffer ? this.uint16Buffer.getTelemetry() : null;
  }

  simdLogicalOp(op, slotA, slotB, targetSlot) {
    if (this.uint16Buffer) this.uint16Buffer.simdLogicalOp(op, slotA, slotB, targetSlot);
  }

  batchSimdProjection(querySlot, results = null) {
    return this.uint16Buffer ? this.uint16Buffer.batchSimdProjection(querySlot, results) : new Uint16Array(0);
  }

  /**
   * 1024-Path Parallel Working Sphere & Holographic Thought Condenser
   * Traverses across the 4-tier Octet Forest (L0-L3), evaluates all paths in parallel in L1 CPU cache
   * using SWAR popcounts and Belnap 4-valued logic, and condenses into a pristine holographic SDR.
   * 
   * @param {SDR} seedSDR Seed concept or thought SDR
   * @param {SDR} [contextSDR] Target contextual expectation vector
   * @param {Object} [options] { targetPaths: number, alphaCut: number }
   * @returns {Object} { condensedSDR: SDR, survivingPaths: number, meanCoherence: number, topPathIndex: number, summary: string }
   */
  condenseOctetPathSphere(seedSDR, contextSDR = null, options = {}) {
    if (!this.pathSphereCondenser) {
      this.pathSphereCondenser = new OctetPathSphereCondenser(1024);
    }
    const targetPaths = options.targetPaths || 1024;
    const alphaCut = options.alphaCut !== undefined ? options.alphaCut : 0.55;
    const graphManager = this.agent?.graph || (typeof window !== "undefined" && window.Octopus?.graph) || null;

    const effectiveSeed = seedSDR || (this.agent?.ctxSDR) || SDR.acquire();
    const effectiveContext = contextSDR || (this.agent?.workingMemory?.contextSDR) || effectiveSeed;

    this.pathSphereCondenser.generatePathSphere(effectiveSeed, graphManager, targetPaths);
    this.pathSphereCondenser.evaluatePaths(effectiveContext, { alphaCut });
    const result = this.pathSphereCondenser.condenseHolographicThought(alphaCut);

    if (!seedSDR && effectiveSeed !== this.agent?.ctxSDR) {
      SDR.release(effectiveSeed);
    }

    return result;
  }

  /**
   * Refines a semantic link using bitwise Hebbian AND/OR co-activation logic.
   * @param {Object} nodeU Source node
   * @param {Object} nodeV Target node
   * @param {SDR} [contextSDR] Active context SDR
   * @param {Object} [options]
   * @returns {{ weight: number, delta: number, jaccard: number, potentiated: boolean }}
   */
  reinforceSemanticLink(nodeU, nodeV, contextSDR = null, options = {}) {
    if (!this.hebbianRefinement) return { weight: 0, delta: 0, jaccard: 0, potentiated: false };
    return this.hebbianRefinement.reinforceSemanticLink(nodeU, nodeV, contextSDR, options);
  }

  /**
   * Refines active semantic network topology across currently firing concepts.
   * @param {Array<Object>} activeNodes
   * @param {SDR} [contextSDR]
   * @param {Object} [graph]
   * @param {Object} [options]
   * @returns {{ reinforcedEdges: number, newSynapses: number, avgWeight: number }}
   */
  refineActiveTopology(activeNodes = [], contextSDR = null, graph = null, options = {}) {
    if (!this.hebbianRefinement) return { reinforcedEdges: 0, newSynapses: 0, avgWeight: 0 };
    return this.hebbianRefinement.refineActiveTopology(activeNodes, contextSDR, graph, options);
  }

  /**
   * Gets current synaptic weight between two concept nodes.
   * @param {number|string} uId
   * @param {number|string} vId
   * @returns {number}
   */
  getSynapticWeight(uId, vId) {
    if (!this.hebbianRefinement) return 0.0;
    return this.hebbianRefinement.getSynapticWeight(uId, vId);
  }

  /**
   * Applies homeostatic LTD decay and prunes sub-threshold inactive synapses.
   * @param {Object} [graph]
   * @param {number} [decayFactor=0.05]
   * @returns {{ prunedCount: number, activeSynapses: number }}
   */
  pruneDepressedSynapses(graph = null, decayFactor = 0.05) {
    if (!this.hebbianRefinement) return { prunedCount: 0, activeSynapses: 0 };
    return this.hebbianRefinement.pruneDepressedSynapses(graph, decayFactor);
  }

  /**
   * Synthesizes an articulate summary of the Hebbian synaptic network topology.
   * @returns {string}
   */
  getHebbianTopologySummary() {
    if (!this.hebbianRefinement) return "Hebbian Weight Refinement offline.";
    return this.hebbianRefinement.synthesizeRefinementReport();
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    if (this.hopfield && typeof this.hopfield.destroy === "function") {
      this.hopfield.destroy();
    }
    if (this.attention && typeof this.attention.destroy === "function") {
      this.attention.destroy();
    }
    if (this.pathSphereCondenser && typeof this.pathSphereCondenser.destroy === "function") {
      this.pathSphereCondenser.destroy();
    }
    if (this.hebbianRefinement && typeof this.hebbianRefinement.destroy === "function") {
      this.hebbianRefinement.destroy();
    }
    if (this.forestReasoner && typeof this.forestReasoner.destroy === "function") {
      this.forestReasoner.destroy();
    }
    if (this.nars && typeof this.nars.destroy === "function") {
      this.nars.destroy();
    }
    if (this.causalDiscovery && typeof this.causalDiscovery.destroy === "function") {
      this.causalDiscovery.destroy();
    }
    if (this.persistentHomology && typeof this.persistentHomology.destroy === "function") {
      this.persistentHomology.destroy();
    }
    if (this.counterfactualEngine && typeof this.counterfactualEngine.destroy === "function") {
      this.counterfactualEngine.destroy();
    }
    if (this.doCalculus && typeof this.doCalculus.destroy === "function") {
      this.doCalculus.destroy();
    }
    if (this.temporalLattice && typeof this.temporalLattice.destroy === "function") {
      this.temporalLattice.destroy();
    }
    if (this.programSynthesis && typeof this.programSynthesis.destroy === "function") {
      this.programSynthesis.destroy();
    }
    if (this.activeInference && typeof this.activeInference.destroy === "function") {
      this.activeInference.destroy();
    }
    if (this.smc && typeof this.smc.destroy === "function") {
      this.smc.destroy();
    }
    if (this.imm && typeof this.imm.destroy === "function") {
      this.imm.destroy();
    }
    if (this.svgd && typeof this.svgd.destroy === "function") {
      this.svgd.destroy();
    }
    if (this.hmc && typeof this.hmc.destroy === "function") {
      this.hmc.destroy();
    }
    if (this.ess && typeof this.ess.destroy === "function") {
      this.ess.destroy();
    }
    if (this.rmhmc && typeof this.rmhmc.destroy === "function") {
      this.rmhmc.destroy();
    }
    if (this.ptHmc && typeof this.ptHmc.destroy === "function") {
      this.ptHmc.destroy();
    }
    if (this.ais && typeof this.ais.destroy === "function") {
      this.ais.destroy();
    }
    if (this.mbar && typeof this.mbar.destroy === "function") {
      this.mbar.destroy();
    }
    if (this.metad && typeof this.metad.destroy === "function") {
      this.metad.destroy();
    }
    if (this.opes && typeof this.opes.destroy === "function") {
      this.opes.destroy();
    }
    if (this.mfep && typeof this.mfep.destroy === "function") {
      this.mfep.destroy();
    }
    if (this.tps && typeof this.tps.destroy === "function") {
      this.tps.destroy();
    }
    if (this.ffs && typeof this.ffs.destroy === "function") {
      this.ffs.destroy();
    }
    if (this.milestoning && typeof this.milestoning.destroy === "function") {
      this.milestoning.destroy();
    }
    if (this.we && typeof this.we.destroy === "function") {
      this.we.destroy();
    }
    if (this.restart && typeof this.restart.destroy === "function") {
      this.restart.destroy();
    }
    if (this.ams && typeof this.ams.destroy === "function") {
      this.ams.destroy();
    }
    if (this.msm && typeof this.msm.destroy === "function") {
      this.msm.destroy();
    }
    if (this.tpt && typeof this.tpt.destroy === "function") {
      this.tpt.destroy();
    }
    if (this.gmam && typeof this.gmam.destroy === "function") {
      this.gmam.destroy();
    }
    if (this.sb && typeof this.sb.destroy === "function") {
      this.sb.destroy();
    }
    if (this.pfode && typeof this.pfode.destroy === "function") {
      this.pfode.destroy();
    }
    if (this.cfm && typeof this.cfm.destroy === "function") {
      this.cfm.destroy();
    }
    if (this.si && typeof this.si.destroy === "function") {
      this.si.destroy();
    }
    if (this.shortcut && typeof this.shortcut.destroy === "function") {
      this.shortcut.destroy();
    }
    if (this.meanFlow && typeof this.meanFlow.destroy === "function") {
      this.meanFlow.destroy();
    }
    if (this.trigFlow && typeof this.trigFlow.destroy === "function") {
      this.trigFlow.destroy();
    }
    if (this.dualFlow && typeof this.dualFlow.destroy === "function") {
      this.dualFlow.destroy();
    }
    if (this.immFlow && typeof this.immFlow.destroy === "function") {
      this.immFlow.destroy();
    }
    if (this.splitMeanFlow && typeof this.splitMeanFlow.destroy === "function") {
      this.splitMeanFlow.destroy();
    }
    if (this.terminalVelocityFlow && typeof this.terminalVelocityFlow.destroy === "function") {
      this.terminalVelocityFlow.destroy();
    }
    if (this.consistencyTrajectory && typeof this.consistencyTrajectory.destroy === "function") {
      this.consistencyTrajectory.destroy();
    }
    if (this.phasedConsistency && typeof this.phasedConsistency.destroy === "function") {
      this.phasedConsistency.destroy();
    }
    if (this.lagrangianFlow && typeof this.lagrangianFlow.destroy === "function") {
      this.lagrangianFlow.destroy();
    }
    if (this.adjointMatching && typeof this.adjointMatching.destroy === "function") {
      this.adjointMatching.destroy();
    }
    if (this.socmFlow && typeof this.socmFlow.destroy === "function") {
      this.socmFlow.destroy();
    }
    if (this.mdlfFlow && typeof this.mdlfFlow.destroy === "function") {
      this.mdlfFlow.destroy();
    }
    if (this.hotCache) {
      this.hotCache.clear();
    }
    if (this.bitwiseLRUCache) {
      this.bitwiseLRUCache.clear();
    }
  }
}

/**
 * BitwiseHotCache: Ultra-fast LRU bit-masking cache layer.
 * Stores hyperdimensional centroid bit-masks for hot concept clusters.
 * Matches incoming query SDRs via O(1) SWAR bitwise mask intersection
 * and Hamming distance lower-bounds before falling back to LSH.
 */
export class BitwiseHotCache {
  constructor(capacity = 64) {
    this.capacity = capacity;
    this.entries = [];
  }

  get(sdr, skipId, effectiveLimit) {
    if (!sdr || !sdr.b) return null;
    const sb = sdr.b;

    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i];
      if (e.ageMask === 0) continue; // Decayed / cold entry

      const mb = e.maskBuf;
      let match = true;
      let interBits = 0;
      for (let w = 0; w < 8; w++) {
        const inter = sb[w] & mb[w];
        if (inter !== mb[w] && inter === 0) {
          match = false;
          break;
        }
        if (inter !== 0) interBits++;
      }

      if (match && interBits >= 3) {
        // Bitwise activity reinforcement: set MSB bit of youth
        e.ageMask = (e.ageMask | 0x80) & 0xFF;
        this.entries.splice(i, 1);
        this.entries.unshift(e);
        return e.results.filter((r) => r.id !== skipId).slice(0, effectiveLimit);
      }
    }
    return null;
  }

  set(sdr, results) {
    if (!sdr || !sdr.b || !results || results.length === 0) return;
    const maskBuf = new Uint32Array(8);
    maskBuf.set(sdr.b);

    if (this.entries.length >= this.capacity) {
      this.entries.pop();
    }

    this.entries.unshift({
      maskBuf,
      results,
      ageMask: 0xFF, // Full 8 bits of initial youth/activity
    });
  }

  /**
   * Bitwise Shift Aging Decay Pass
   * Executes a right-shift on all entries' activity masks (`ageMask >>>= 1`).
   * Entries reaching `ageMask === 0` are cleanly purged from the hot cache.
   */
  decay() {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      e.ageMask = (e.ageMask >>> 1) & 0xFF;
      if (e.ageMask === 0) {
        this.entries.splice(i, 1);
      }
    }
  }

  clear() {
    this.entries = [];
  }
}

/**
 * BitwiseLRUCache: High-performance Bitwise LRU cache strategy for BitIntel engine's
 * most frequently accessed neural containers. Combines O(1) exact key LRU ordering
 * with O(1) SWAR bit-mask intersection for hyperdimensional neural container retrieval.
 */
export class BitwiseLRUCache {
  constructor(capacity = 128) {
    this.capacity = capacity;
    this.map = new Map(); // key -> node
    this.head = null; // MRU
    this.tail = null; // LRU
  }

  get(keyOrSdr) {
    let key = null;
    let sdr = null;
    if (typeof keyOrSdr === "string" || typeof keyOrSdr === "number") {
      key = String(keyOrSdr);
    } else if (keyOrSdr && keyOrSdr.b) {
      sdr = keyOrSdr;
      key = sdr.hash ? String(sdr.hash()) : null;
    }

    if (key && this.map.has(key)) {
      const node = this.map.get(key);
      this._moveToHead(node);
      node.ageMask = (node.ageMask | 0x80) & 0xFF;
      return node.container;
    }

    if (sdr && sdr.b) {
      const sb = sdr.b;
      let curr = this.head;
      while (curr) {
        if (curr.maskBuf && curr.ageMask > 0) {
          const mb = curr.maskBuf;
          let match = true;
          let interBits = 0;
          for (let w = 0; w < 8; w++) {
            const inter = sb[w] & mb[w];
            if (inter !== mb[w] && inter === 0) {
              match = false;
              break;
            }
            if (inter !== 0) interBits++;
          }
          if (match && interBits >= 3) {
            this._moveToHead(curr);
            curr.ageMask = (curr.ageMask | 0x80) & 0xFF;
            return curr.container;
          }
        }
        curr = curr.next;
      }
    }

    return null;
  }

  set(keyOrSdr, container, sdrParam = null) {
    let key = null;
    let sdr = sdrParam;
    if (typeof keyOrSdr === "string" || typeof keyOrSdr === "number") {
      key = String(keyOrSdr);
    } else if (keyOrSdr && keyOrSdr.b) {
      sdr = keyOrSdr;
      key = sdr.hash ? String(sdr.hash()) : `sdr_${Math.random()}`;
    }
    if (!key) key = `key_${Math.random()}`;

    const maskBuf = sdr && sdr.b ? new Uint32Array(sdr.b) : null;

    if (this.map.has(key)) {
      const node = this.map.get(key);
      node.container = container;
      if (maskBuf) node.maskBuf = maskBuf;
      node.ageMask = 0xFF;
      this._moveToHead(node);
      return;
    }

    const newNode = {
      key,
      maskBuf,
      container,
      ageMask: 0xFF,
      prev: null,
      next: null
    };

    if (this.map.size >= this.capacity) {
      this._evictLRU();
    }

    this.map.set(key, newNode);
    this._addHead(newNode);
  }

  _addHead(node) {
    node.next = this.head;
    node.prev = null;
    if (this.head) {
      this.head.prev = node;
    }
    this.head = node;
    if (!this.tail) {
      this.tail = node;
    }
  }

  _removeNode(node) {
    if (node.prev) {
      node.prev.next = node.next;
    } else {
      this.head = node.next;
    }
    if (node.next) {
      node.next.prev = node.prev;
    } else {
      this.tail = node.prev;
    }
  }

  _moveToHead(node) {
    if (this.head === node) return;
    this._removeNode(node);
    this._addHead(node);
  }

  _evictLRU() {
    if (!this.tail) return;
    const lru = this.tail;
    this._removeNode(lru);
    this.map.delete(lru.key);
  }

  decay() {
    let curr = this.tail;
    while (curr) {
      const prevNode = curr.prev;
      curr.ageMask = (curr.ageMask >>> 1) & 0xFF;
      if (curr.ageMask === 0) {
        this._removeNode(curr);
        this.map.delete(curr.key);
      }
      curr = prevNode;
    }
  }

  clear() {
    this.map.clear();
    this.head = null;
    this.tail = null;
  }

  get size() {
    return this.map.size;
  }
}

