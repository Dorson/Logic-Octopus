import { AutonomousScheduler } from "./AutonomousScheduler.js";
import { MemoryCondenser } from "../cognition/MemoryCondenser.js";
import { SleepManager } from "../cognition/SleepManager.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import {
  GraphManager,
  DB,
  HierarchicalMemory,
  WorkingMemory,
} from "../memory.js";
import { PeerSwarm } from "../swarm.js";
import {
  ReasoningEngine,
  QuineEngine,
  BitwiseSelfOptimizer,
  MathEngine,
  CompassionEngine,
  TemporalEngine,
  DreamingEngine,
  SyntaxFlywheel,
  EvolutionaryEngine,
  CognitiveSwarmEngine,
  GlobalWorkspaceOrchestrator,
  AssumptionVerificationEngine,
  DriveEngine,
  ReflexEngine,
  PredictiveCoding,
  ActionStreamEngine,
  FocusedThoughtChainEngine,
} from "../engine.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { CascadingBeliefPropagator } from "../intel/CascadingBeliefPropagator.js";
import { ToolForge } from "../ToolForge.js";
import { DataIngestor } from "../DataIngestor.js";
import { autobiographicalMemory } from "../memory/AutobiographicalMemory.js";
import { VM } from "../VM.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { HierarchicalBinder } from "../HierarchicalBinder.js";
import { VFS } from "../vfs.js";
import { bus } from "../bus.js";
import { MetaprocessController } from "../cognition/MetaprocessManager.js";
import { BitwiseEmotionalModel } from "../cognition/BitwiseEmotionalModel.js";
import { createOperationalDriveController, installOperationalDriveAccessor } from "../cognition/OperationalDriveController.js";
import { DialogueManager } from "../cognition/DialogueManager.js";
import { AnalogyEngine } from "../cognition/AnalogyEngine.js";
import { Autobiographer } from "../cognition/Autobiographer.js";
import { LivingMemoirManager } from "../cognition/LivingMemoirManager.js";
import { HierarchicalGoalPlanner } from "../cognition/HierarchicalGoalPlanner.js";
import { KnowledgeSynthesizer } from "../cognition/KnowledgeSynthesizer.js";
import { BitwiseEpistemicDebate } from "../cognition/BitwiseEpistemicDebate.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";
import { EpistemicEvidenceLedger } from "../cognition/EpistemicEvidenceLedger.js";
import { UserTaskLedger } from "../cognition/UserTaskLedger.js";
import { vocabularyManager } from "../cognition/VocabularyManager.js";

import { BitwisePersistentHomology } from "../intel/BitwisePersistentHomology.js";
import { BitwiseCausalDiscovery } from "../intel/BitwiseCausalDiscovery.js";
import { BitwiseActiveInference } from "../intel/BitwiseActiveInference.js";
import { BitwiseVoICalculator } from "../intel/BitwiseVoICalculator.js";
import { AutonomousThoughtSelector } from "../cognition/AutonomousThoughtSelector.js";
import { EpistemicArtifactSynthesizer } from "../cognition/EpistemicArtifactSynthesizer.js";
import { MetaLearner } from "../cognition/MetaLearner.js";
import { bitwiseGrammarClassifier } from "../cognition/BitwiseGrammarClassifier.js";
import { semanticTensorPathEngine } from "../cognition/SemanticTensorPathEngine.js";
import { CompositionalQAEngine, compositionalQAEngine } from "../cognition/CompositionalQAEngine.js";
import { DialecticAntiHallucinationEngine, dialecticAntiHallucinationEngine } from "../cognition/DialecticAntiHallucinationEngine.js";
import { AnalogicalTensorFunctorEngine, analogicalTensorFunctorEngine } from "../cognition/AnalogicalTensorFunctorEngine.js";
import { SwarmGossipDebateEngine, swarmGossipDebateEngine } from "../cognition/SwarmGossipDebateEngine.js";
import { LongHorizonFlywheelEngine, longHorizonFlywheelEngine } from "../cognition/LongHorizonFlywheelEngine.js";
import { SyntacticRoleDisambiguator, syntacticRoleDisambiguator } from "../cognition/SyntacticRoleDisambiguator.js";
import { MetaCuriosityCurriculumEngine, metaCuriosityCurriculumEngine } from "../cognition/MetaCuriosityCurriculumEngine.js";
import { DialecticSynthesisFlywheel, dialecticSynthesisFlywheel } from "../cognition/DialecticSynthesisFlywheel.js";
import { AffectiveHomeostasisEngine, affectiveHomeostasisEngine } from "../cognition/AffectiveHomeostasisEngine.js";
import { SensorimotorSpatialEngine, sensorimotorSpatialEngine } from "../cognition/SensorimotorSpatialEngine.js";
import { IntrospectiveMetaConfidenceEngine, introspectiveMetaConfidenceEngine } from "../cognition/IntrospectiveMetaConfidenceEngine.js";
import { SemanticFunctorCategoryEngine, semanticFunctorCategoryEngine } from "../cognition/SemanticFunctorCategoryEngine.js";
import { SwarmBFTEpistemicFusionEngine, swarmBFTEpistemicFusionEngine } from "../cognition/SwarmBFTEpistemicFusionEngine.js";
import { SelfBootstrappingMetaOntologyEngine, selfBootstrappingMetaOntologyEngine } from "../cognition/SelfBootstrappingMetaOntologyEngine.js";
import { NeuromorphicSpikingHomeostasisEngine, neuromorphicSpikingHomeostasisEngine } from "../cognition/NeuromorphicSpikingHomeostasisEngine.js";
import { QuantumSuperpositionSearchEngine, quantumSuperpositionSearchEngine } from "../cognition/QuantumSuperpositionSearchEngine.js";
import { ThermodynamicEpistemicEngine, thermodynamicEpistemicEngine } from "../cognition/ThermodynamicEpistemicEngine.js";
import { CategoricalSheafEpistemicEngine, categoricalSheafEpistemicEngine } from "../cognition/CategoricalSheafEpistemicEngine.js";
import { ActiveInferencePolicyEngine, activeInferencePolicyEngine } from "../cognition/ActiveInferencePolicyEngine.js";
import { HolographicAssociativeSpinGlassEngine, holographicAssociativeSpinGlassEngine } from "../cognition/HolographicAssociativeSpinGlassEngine.js";
import { RiemannianGeodesicEngine, riemannianGeodesicEngine } from "../cognition/RiemannianGeodesicEngine.js";
import { NonAbelianGaugeEngine, nonAbelianGaugeEngine } from "../cognition/NonAbelianGaugeEngine.js";
import { AlgebraicKTheoryEngine, algebraicKTheoryEngine } from "../cognition/AlgebraicKTheoryEngine.js";
import { NonCommutativeSpectralEngine, nonCommutativeSpectralEngine } from "../cognition/NonCommutativeSpectralEngine.js";
import { ChernSimonsTQFTEngine, chernSimonsTQFTEngine } from "../cognition/ChernSimonsTQFTEngine.js";
import { MirrorSymmetryEngine, mirrorSymmetryEngine } from "../cognition/MirrorSymmetryEngine.js";
import { DerivedGeometryEngine, derivedGeometryEngine } from "../cognition/DerivedGeometryEngine.js";
import { MotivicCohomologyEngine, motivicCohomologyEngine } from "../cognition/MotivicCohomologyEngine.js";
import { PerfectoidAdicEngine, perfectoidAdicEngine } from "../cognition/PerfectoidAdicEngine.js";
import { InfinityOperadEngine, infinityOperadEngine } from "../cognition/InfinityOperadEngine.js";
import { LanglandsDualityEngine, langlandsDualityEngine } from "../cognition/LanglandsDualityEngine.js";
import { CondensedSolidEngine, condensedSolidEngine } from "../cognition/CondensedSolidEngine.js";
import { AnabelianGeometryEngine, anabelianGeometryEngine } from "../cognition/AnabelianGeometryEngine.js";
import { MotivicCompactEngine, motivicCompactEngine } from "../cognition/MotivicCompactEngine.js";
import { GeometricSatakeEngine, geometricSatakeEngine } from "../cognition/GeometricSatakeEngine.js";
import { NonAbelianHodgeEngine, nonAbelianHodgeEngine } from "../cognition/NonAbelianHodgeEngine.js";
import { CondensedLiquidEngine, condensedLiquidEngine } from "../cognition/CondensedLiquidEngine.js";
import { LiquidDeRhamEngine, liquidDeRhamEngine } from "../cognition/LiquidDeRhamEngine.js";
import { PrismaticCohomologyEngine, prismaticCohomologyEngine } from "../cognition/PrismaticCohomologyEngine.js";
import { AnalyticDiamondsEngine, analyticDiamondsEngine } from "../cognition/AnalyticDiamondsEngine.js";
import { TruthMaintenanceEngine, truthMaintenanceEngine } from "../cognition/TruthMaintenanceEngine.js";
import { HNSWVectorIndexEngine, hnswVectorIndexEngine } from "../cognition/HNSWVectorIndexEngine.js";
import { BM25RerankingEngine, bm25RerankingEngine } from "../cognition/BM25RerankingEngine.js";
import { StreamingSketchesEngine, streamingSketchesEngine } from "../cognition/StreamingSketchesEngine.js";
import { GraphAlgorithmsEngine, graphAlgorithmsEngine } from "../cognition/GraphAlgorithmsEngine.js";
import { KGEmbeddingsEngine, kgEmbeddingsEngine } from "../cognition/KGEmbeddingsEngine.js";
import { DatalogASPEngine, datalogASPEngine } from "../cognition/DatalogASPEngine.js";
import { ProbLogEngine, problogEngine } from "../cognition/ProbLogEngine.js";
import { SpatialTemporalAlgebraEngine, spatialTemporalAlgebraEngine } from "../cognition/SpatialTemporalAlgebraEngine.js";
import { AutomatedTheoremProverEngine, automatedTheoremProverEngine } from "../cognition/AutomatedTheoremProverEngine.js";
import { DescriptionLogicTableauEngine, descriptionLogicTableauEngine } from "../cognition/DescriptionLogicTableauEngine.js";
import { ModalLogicKripkeEngine, modalLogicKripkeEngine } from "../cognition/ModalLogicKripkeEngine.js";
import { LinearTemporalLogicModelChecker, linearTemporalLogicModelChecker } from "../cognition/LinearTemporalLogicModelChecker.js";
import { ComputationTreeLogicModelChecker, computationTreeLogicModelChecker } from "../cognition/ComputationTreeLogicModelChecker.js";
import { AlternatingTimeLogicGameSynthesizer, alternatingTimeLogicGameSynthesizer } from "../cognition/AlternatingTimeLogicGameSynthesizer.js";
import { EpistemicDynamicLogicEngine, epistemicDynamicLogicEngine } from "../cognition/EpistemicDynamicLogicEngine.js";
import { JunctionTreeInferenceEngine, junctionTreeInferenceEngine } from "../cognition/JunctionTreeInferenceEngine.js";
import { POMDPBeliefPlannerEngine, pomdpBeliefPlannerEngine } from "../cognition/POMDPBeliefPlannerEngine.js";
import { InfluenceDiagramVOIEngine, influenceDiagramVOIEngine } from "../cognition/InfluenceDiagramVOIEngine.js";
import { NashRegretEquilibriumEngine, nashRegretEquilibriumEngine } from "../cognition/NashRegretEquilibriumEngine.js";
import { MechanismDesignVCGEngine, mechanismDesignVCGEngine } from "../cognition/MechanismDesignVCGEngine.js";
import { CooperativeShapleyCoreEngine, cooperativeShapleyCoreEngine } from "../cognition/CooperativeShapleyCoreEngine.js";
import { SocialChoiceSchulzeEngine, socialChoiceSchulzeEngine } from "../cognition/SocialChoiceSchulzeEngine.js";
import { SimplexPrimalDualEngine, simplexPrimalDualEngine } from "../cognition/SimplexPrimalDualEngine.js";
import { IntegerBranchAndBoundEngine, integerBranchAndBoundEngine } from "../cognition/IntegerBranchAndBoundEngine.js";
import { QuadraticKKTEngine, quadraticKKTEngine } from "../cognition/QuadraticKKTEngine.js";
import { ConicADMMConsensusEngine, conicADMMConsensusEngine } from "../cognition/ConicADMMConsensusEngine.js";
import { SemidefiniteSpectralEngine, semidefiniteSpectralEngine } from "../cognition/SemidefiniteSpectralEngine.js";
import { SinkhornTransportEngine, sinkhornTransportEngine } from "../cognition/SinkhornTransportEngine.js";
import { WassersteinDROEngine, wassersteinDROEngine } from "../cognition/WassersteinDROEngine.js";
import { StochasticLQREngine, stochasticLQREngine } from "../cognition/StochasticLQREngine.js";
import { ModelPredictiveBarrierEngine, modelPredictiveBarrierEngine } from "../cognition/ModelPredictiveBarrierEngine.js";
import { KalmanRTSSmootherEngine, kalmanRTSSmootherEngine } from "../cognition/KalmanRTSSmootherEngine.js";
import { UnscentedFactorGraphEngine, unscentedFactorGraphEngine } from "../cognition/UnscentedFactorGraphEngine.js";
import { ParticleFilterSMCEngine, particleFilterSMCEngine } from "../cognition/ParticleFilterSMCEngine.js";
import { RaoBlackwellizedIMMEngine, raoBlackwellizedIMMEngine } from "../cognition/RaoBlackwellizedIMMEngine.js";
import { SteinVariationalInferenceEngine, steinVariationalInferenceEngine } from "../cognition/SteinVariationalInferenceEngine.js";
import { HamiltonianSymplecticSamplerEngine, hamiltonianSymplecticSamplerEngine } from "../cognition/HamiltonianSymplecticSamplerEngine.js";
import { EllipticalSliceManifoldSamplerEngine, ellipticalSliceManifoldSamplerEngine } from "../cognition/EllipticalSliceManifoldSamplerEngine.js";
import { RiemannManifoldHamiltonianSamplerEngine, riemannManifoldHamiltonianSamplerEngine } from "../cognition/RiemannManifoldHamiltonianSamplerEngine.js";
import { ReplicaExchangePTBridgeSamplerEngine, replicaExchangePTBridgeSamplerEngine } from "../cognition/ReplicaExchangePTBridgeSamplerEngine.js";
import { JarzynskiAnnealedImportanceEngine, jarzynskiAnnealedImportanceEngine } from "../cognition/JarzynskiAnnealedImportanceEngine.js";
import { UmbrellaMBARThermodynamicEngine, umbrellaMBARThermodynamicEngine } from "../cognition/UmbrellaMBARThermodynamicEngine.js";
import { WellTemperedMetadynamicsEngine, wellTemperedMetadynamicsEngine } from "../cognition/WellTemperedMetadynamicsEngine.js";
import { OPESABFSamplingEngine, opesAbfSamplingEngine } from "../cognition/OPESABFSamplingEngine.js";
import { MFEPStringCommittorEngine, mfepStringCommittorEngine } from "../cognition/MFEPStringCommittorEngine.js";
import { TPSReactiveFluxEngine, tpsReactiveFluxEngine } from "../cognition/TPSReactiveFluxEngine.js";
import { ForwardFluxSamplingEngine, forwardFluxSamplingEngine } from "../cognition/ForwardFluxSamplingEngine.js";
import { MilestoningTISEngine, milestoningTisEngine } from "../cognition/MilestoningTISEngine.js";
import { WeightedEnsembleEngine, weightedEnsembleEngine } from "../cognition/WeightedEnsembleEngine.js";
import { RESTARTSplittingEngine, restartSplittingEngine } from "../cognition/RESTARTSplittingEngine.js";
import { AdaptiveMultilevelSplittingEngine, amsEngine } from "../cognition/AdaptiveMultilevelSplittingEngine.js";
import { MarkovStatePCCAEngine, msmEngine } from "../cognition/MarkovStatePCCAEngine.js";
import { TransitionPathTheoryEngine, tptEngine } from "../cognition/TransitionPathTheoryEngine.js";
import { GeometricMinActionInstantonEngine, gmamEngine } from "../cognition/GeometricMinActionInstantonEngine.js";
import { SchrodingerBridgeEngine, schrodingerBridgeEngine } from "../cognition/SchrodingerBridgeEngine.js";
import { ProbabilityFlowScoreEngine, pfodeEngine } from "../cognition/ProbabilityFlowScoreEngine.js";
import { ConditionalFlowRectifiedEngine, cfmEngine } from "../cognition/ConditionalFlowRectifiedEngine.js";
import { StochasticInterpolantConsistencyEngine, siEngine } from "../cognition/StochasticInterpolantConsistencyEngine.js";
import { ShortcutProgressiveFlowEngine, shortcutEngine } from "../cognition/ShortcutProgressiveFlowEngine.js";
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
import { DecoupledUIQueue, decoupledUIQueue } from "../cognition/DecoupledUIQueue.js";

import { KnowledgeManager } from "./KnowledgeManager.js";
import { PersistenceManager } from "./PersistenceManager.js";
import { CognitionManager } from "./CognitionManager.js";
import { EpisodicMemory } from "./EpisodicMemory.js";
import { SemanticDataLoader } from "./SemanticDataLoader.js";
import { InterruptController } from "./InterruptController.js";
import { StateTransitionVerifier } from "./StateTransitionVerifier.js";
import { CognitiveGovernor } from "./CognitiveGovernor.js";
import { ToolAffordanceEngine } from "../engine/ToolAffordanceEngine.js";
import { CognitionWorkerBridge } from "./CognitionWorkerBridge.js";

const UI = {
  memoryLimit: 25000,
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
  updLattice: (nodes) => bus.emit("SYS_LATTICE", nodes),
};

bus.on("SYS_CONFIG_UPDATE", (config) => {
  if (config.memoryLimit) UI.memoryLimit = config.memoryLimit;
});

const FLAG_PROTECTED = 32;

const SENSORY_SWEEP_COOLDOWN_MS = 30_000;

// Per-instance task credentials stay module-private. This also lets isolated
// prototype-based test doubles exercise ordinary queue behavior without a
// JavaScript private-field brand error or fabricated task identity.
const userTaskStateByAgent = new WeakMap();

export class AgentCore {
  constructor() {
    createOperationalDriveController(this);
    const userTaskIngressAuthority = Object.freeze(Object.create(null));
    this.userTaskLedger = new UserTaskLedger(userTaskIngressAuthority);
    userTaskStateByAgent.set(this, {
      authority: userTaskIngressAuthority,
      tickets: new WeakMap(),
    });
    this.bus = bus;
     // Ensure global access for all engines
    this.VM = VM;
    this.memoryLimit = UI.memoryLimit;
    this.graph = new GraphManager(BitIntel);
    this.graph.agent = this;
    this.swarm = new PeerSwarm(this);
    this.reasoning = new ReasoningEngine(this);
    this.reasoningEngine = this.reasoning; // Alias for ToolForge compatibility
    this.engine = this.reasoning; // Alias for LogicTools compatibility
    this.logicEngine = this.reasoning.logicEngine;
    this.logic = this.logicEngine;
    this.deductionEngine = this.reasoning.deductionEngine;
    this.forwardModel = this.reasoning.forwardModel; // Direct alias for forward world model
    this.theoryOfMind = this.reasoning.theoryOfMindEngine; // Direct alias for ToM
    this.tom = this.theoryOfMind;
    this.metacognitive = this.reasoning.metacognitiveEngine;
    this.metacognition = this.metacognitive;
    this.metacognitiveEngine = this.metacognitive;
    this.consistency = this.reasoning.consistencyEngine;
    this.consistencyEngine = this.consistency;
    this.probabilistic = this.reasoning.probabilisticEngine;
    this.probabilisticEngine = this.probabilistic;
    this.abductive = this.reasoning.abductiveEngine;
    this.abductiveEngine = this.abductive;
    this.quantumCognition = this.reasoning.quantumCognition;
    this.quantumCognitionEngine = this.quantumCognition;
    this.fallacy = this.reasoning.fallacyEngine;
    this.fallacyEngine = this.fallacy;
    this.abductive = this.reasoning.abductiveEngine;
    this.abductiveEngine = this.abductive;
    this.activeInferenceEngine = this.reasoning.activeInference;
    this.booleanSat = this.reasoning.logicEngine?.booleanSat;
    this.booleanSATEngine = this.booleanSat;
    this.htn = this.reasoning.htnEngine;
    this.htnEngine = this.htn;
    this.workingMemory = new WorkingMemory();
    this.episodicMemory = new EpisodicMemory(this);
    this.metaprocess = new MetaprocessController(this);
    this.goalManager = this.metaprocess.goalManager;
    const userTaskState = userTaskStateByAgent.get(this);
    this.userTaskLedger.registerGoalManager(userTaskState.authority, this.goalManager);
    this.emotions = new BitwiseEmotionalModel();
    this.emotionalModel = this.emotions; // Direct alias for emotional model
    this.dialogue = new DialogueManager(this);
    this.dialogueManager = this.dialogue;
    this.analogy = new AnalogyEngine(this);
    this.analogyEngine = this.analogy; // Alias for MetacognitiveEngine and Forge compatibility
    this.knowledgeSynthesizer = KnowledgeSynthesizer;
    this.knowledgeSynthesizer.init(this);
    this.epistemicDebate = new BitwiseEpistemicDebate(this);
    this.causalDiscovery = new BitwiseCausalDiscovery(this);
    this.persistentHomology = new BitwisePersistentHomology(this);
    this.activeInference = new BitwiseActiveInference(this);
    this.optimizer = new BitwiseSelfOptimizer(this);
    this.hierarchical = new HierarchicalMemory(this, BitIntel);
    this.hierarchicalMemory = this.hierarchical;
    this.intel = BitIntel;
    this.temporal = this.reasoning.temporalEngine;
    this.temporalEngine = this.temporal;
    this.compassion = new CompassionEngine(this);
    this.sleepManager = new SleepManager(this);
    this.drives = new DriveEngine(this);
    this.reflexes = new ReflexEngine(this);

    this.knowledge = new KnowledgeManager(this);
    // Persist source provenance separately from the semantic knowledge graph.
    // Observations are never treated as independently validated facts by default.
    this.epistemicEvidenceLedger = new EpistemicEvidenceLedger(this);
    this.persistence = new PersistenceManager(this);
    this.dreaming = new DreamingEngine(this);
    this.syntaxFlywheel = new SyntaxFlywheel(this);
    this.evolutionaryEngine = new EvolutionaryEngine(this);
    this.cognitiveSwarm = new CognitiveSwarmEngine(this);
    this.cognitiveSwarmEngine = this.cognitiveSwarm;
    this.assumptionVerifier = this.reasoning.assumptionVerifier;
    this.assumptionVerification = this.assumptionVerifier;
    this.globalWorkspace = new GlobalWorkspaceOrchestrator(this);
    this.predictiveCoding = new PredictiveCoding(3, this);
    this.cognition = new CognitionManager(this);
    // MetaprocessController constructs the mapper first; AgentCore exposes that
    // same instance so graph mapping, affordances and readiness have one owner.
    this.environmentMapper = this.metaprocess.environmentMapper;
    this.actionStream = new ActionStreamEngine(this);
    this.actionStreamEngine = this.actionStream;
    this.interruptController = new InterruptController(this, {
      cycleBudget: 16,
      outputCycleBudget: 24,
      stagnationBudget: 16,
      timeBudgetMs: 12000,
    });
    this.stateVerifier = new StateTransitionVerifier(this);
    this.stateTransitionVerifier = this.stateVerifier;
    this.metaLearner = MetaLearner;
    try { MetaLearner.init(this); } catch (e) {}
    this.dynamicMetaTuner = MetaLearner.dynamicMetaTuner;
    this.dynamicMetaTuning = this.dynamicMetaTuner;
    this.governor = new CognitiveGovernor(this);
    this.cognitiveGovernor = this.governor;
    this.toolAffordances = new ToolAffordanceEngine(this);
    this.toolAffordanceEngine = this.toolAffordances;
    this.voi = new BitwiseVoICalculator(this);
    this.voiCalculator = this.voi;
    this.thoughtChain = new FocusedThoughtChainEngine(this);
    this.focusedThoughtChain = this.thoughtChain;
    this.thoughtSelector = new AutonomousThoughtSelector(this);
    this.inquirySelector = this.thoughtSelector;
    this.epistemicMaturity = this.thoughtSelector.epistemicMaturity;
    this.wisdomScore = this.thoughtSelector.wisdomScore;
    this.wisdomTitle = this.thoughtSelector.wisdomTitle;
    this.artifactSynthesizer = new EpistemicArtifactSynthesizer(this);
    this.epistemicArtifactSynthesizer = this.artifactSynthesizer;
    this.grammarClassifier = bitwiseGrammarClassifier;
    this.tensorPathEngine = semanticTensorPathEngine;
    this.qaEngine = new CompositionalQAEngine(this, this.tensorPathEngine, this.grammarClassifier);
    this.compositionalQAEngine = this.qaEngine;
    this.antiHallucinationEngine = new DialecticAntiHallucinationEngine(this);
    this.dialecticAntiHallucinationEngine = this.antiHallucinationEngine;
    this.tensorFunctorEngine = new AnalogicalTensorFunctorEngine(this);
    this.analogicalTensorFunctorEngine = this.tensorFunctorEngine;
    this.swarmDebateEngine = new SwarmGossipDebateEngine(this);
    this.swarmGossipDebateEngine = this.swarmDebateEngine;
    this.flywheelEngine = new LongHorizonFlywheelEngine(this);
    this.longHorizonFlywheelEngine = this.flywheelEngine;
    this.disambiguator = new SyntacticRoleDisambiguator(this);
    this.syntacticRoleDisambiguator = this.disambiguator;
    this.curriculumEngine = new MetaCuriosityCurriculumEngine(this);
    this.metaCuriosityCurriculumEngine = this.curriculumEngine;
    this.dialecticFlywheel = new DialecticSynthesisFlywheel(this);
    this.dialecticSynthesisFlywheel = this.dialecticFlywheel;
    this.homeostasisEngine = new AffectiveHomeostasisEngine(this);
    this.affectiveHomeostasisEngine = this.homeostasisEngine;
    this.spatialEngine = new SensorimotorSpatialEngine(this);
    this.sensorimotorSpatialEngine = this.spatialEngine;
    this.metaConfidenceEngine = new IntrospectiveMetaConfidenceEngine(this);
    this.introspectiveMetaConfidenceEngine = this.metaConfidenceEngine;
    this.functorCategoryEngine = new SemanticFunctorCategoryEngine(this);
    this.semanticFunctorCategoryEngine = this.functorCategoryEngine;
    this.swarmBFTEngine = new SwarmBFTEpistemicFusionEngine(this);
    this.swarmBFTEpistemicFusionEngine = this.swarmBFTEngine;
    this.metaOntologyEngine = new SelfBootstrappingMetaOntologyEngine(this);
    this.selfBootstrappingMetaOntologyEngine = this.metaOntologyEngine;
    this.neuromorphicSpikingEngine = new NeuromorphicSpikingHomeostasisEngine(this);
    this.spikingHomeostasisEngine = this.neuromorphicSpikingEngine;
    this.quantumSuperpositionEngine = new QuantumSuperpositionSearchEngine(this);
    this.superpositionSearchEngine = this.quantumSuperpositionEngine;
    this.thermodynamicEngine = new ThermodynamicEpistemicEngine(this);
    this.thermodynamicEpistemicEngine = this.thermodynamicEngine;
    this.categoricalSheafEngine = new CategoricalSheafEpistemicEngine(this);
    this.sheafEpistemicEngine = this.categoricalSheafEngine;
    this.activeInferenceEngine = new ActiveInferencePolicyEngine(this);
    this.activeInferencePolicyEngine = this.activeInferenceEngine;
    this.spinGlassEngine = new HolographicAssociativeSpinGlassEngine(this);
    this.holographicSpinGlassEngine = this.spinGlassEngine;
    this.riemannianEngine = new RiemannianGeodesicEngine(this);
    this.riemannianGeodesicEngine = this.riemannianEngine;
    this.gaugeEngine = new NonAbelianGaugeEngine(this);
    this.nonAbelianGaugeEngine = this.gaugeEngine;
    this.kTheoryEngine = new AlgebraicKTheoryEngine(this);
    this.algebraicKTheoryEngine = this.kTheoryEngine;
    this.spectralEngine = new NonCommutativeSpectralEngine(this);
    this.nonCommutativeSpectralEngine = this.spectralEngine;
    this.tqftEngine = new ChernSimonsTQFTEngine(this);
    this.chernSimonsTQFTEngine = this.tqftEngine;
    this.mirrorEngine = new MirrorSymmetryEngine(this);
    this.mirrorSymmetryEngine = this.mirrorEngine;
    this.derivedEngine = new DerivedGeometryEngine(this);
    this.derivedGeometryEngine = this.derivedEngine;
    this.motivicEngine = new MotivicCohomologyEngine(this);
    this.motivicCohomologyEngine = this.motivicEngine;
    this.perfectoidEngine = new PerfectoidAdicEngine(this);
    this.perfectoidAdicEngine = this.perfectoidEngine;
    this.operadEngine = new InfinityOperadEngine(this);
    this.infinityOperadEngine = this.operadEngine;
    this.langlandsEngine = new LanglandsDualityEngine(this);
    this.langlandsDualityEngine = this.langlandsEngine;
    this.condensedSolidEngine = new CondensedSolidEngine(this);
    this.solidEngine = this.condensedSolidEngine;
    this.anabelianEngine = new AnabelianGeometryEngine(this);
    this.anabelianGeometryEngine = this.anabelianEngine;
    this.motivicCompactEngine = new MotivicCompactEngine(this);
    this.compactMotivicEngine = this.motivicCompactEngine;
    this.geometricSatakeEngine = new GeometricSatakeEngine(this);
    this.satakeEngine = this.geometricSatakeEngine;
    this.nonAbelianHodgeEngine = new NonAbelianHodgeEngine(this);
    this.hodgeEngine = this.nonAbelianHodgeEngine;
    this.condensedLiquidEngine = new CondensedLiquidEngine(this);
    this.liquidEngine = this.condensedLiquidEngine;
    this.liquidDeRhamEngine = new LiquidDeRhamEngine(this);
    this.deRhamEngine = this.liquidDeRhamEngine;
    this.prismaticCohomologyEngine = new PrismaticCohomologyEngine(this);
    this.prismaticEngine = this.prismaticCohomologyEngine;
    this.analyticDiamondsEngine = new AnalyticDiamondsEngine(this);
    this.diamondEngine = this.analyticDiamondsEngine;
    this.truthMaintenanceEngine = new TruthMaintenanceEngine(this);
    this.jtms = this.truthMaintenanceEngine;
    this.hnswVectorIndexEngine = new HNSWVectorIndexEngine(this);
    this.hnsw = this.hnswVectorIndexEngine;
    this.bm25RerankingEngine = new BM25RerankingEngine(this);
    this.bm25 = this.bm25RerankingEngine;
    this.streamingSketchesEngine = new StreamingSketchesEngine(this);
    this.sketches = this.streamingSketchesEngine;
    this.graphAlgorithmsEngine = new GraphAlgorithmsEngine(this);
    this.graphAlgorithms = this.graphAlgorithmsEngine;
    this.ppr = this.graphAlgorithmsEngine;
    this.kgEmbeddingsEngine = new KGEmbeddingsEngine(this);
    this.kg = this.kgEmbeddingsEngine;
    this.datalogASPEngine = new DatalogASPEngine(this);
    this.datalog = this.datalogASPEngine;
    this.asp = this.datalogASPEngine;
    this.problogEngine = new ProbLogEngine(this);
    this.problog = this.problogEngine;
    this.spatialTemporalAlgebraEngine = new SpatialTemporalAlgebraEngine(this);
    this.qstr = this.spatialTemporalAlgebraEngine;
    this.automatedTheoremProverEngine = new AutomatedTheoremProverEngine(this);
    this.atp = this.automatedTheoremProverEngine;
    this.descriptionLogicTableauEngine = new DescriptionLogicTableauEngine(this);
    this.dl = this.descriptionLogicTableauEngine;
    this.modalLogicKripkeEngine = new ModalLogicKripkeEngine(this);
    this.modal = this.modalLogicKripkeEngine;
    this.linearTemporalLogicModelChecker = new LinearTemporalLogicModelChecker(this);
    this.ltl = this.linearTemporalLogicModelChecker;
    this.computationTreeLogicModelChecker = new ComputationTreeLogicModelChecker(4);
    this.ctl = this.computationTreeLogicModelChecker;
    this.alternatingTimeLogicGameSynthesizer = new AlternatingTimeLogicGameSynthesizer(this);
    this.atl = this.alternatingTimeLogicGameSynthesizer;
    this.epistemicDynamicLogicEngine = new EpistemicDynamicLogicEngine(this);
    this.epistemic = this.epistemicDynamicLogicEngine;
    this.junctionTreeInferenceEngine = new JunctionTreeInferenceEngine(this);
    this.junctionTree = this.junctionTreeInferenceEngine;
    this.jtree = this.junctionTreeInferenceEngine;
    this.pomdpBeliefPlannerEngine = new POMDPBeliefPlannerEngine(this);
    this.pomdp = this.pomdpBeliefPlannerEngine;
    this.pbvi = this.pomdpBeliefPlannerEngine;
    this.influenceDiagramVOIEngine = new InfluenceDiagramVOIEngine(this);
    this.influenceDiagram = this.influenceDiagramVOIEngine;
    this.influenceDiagramVOI = this.influenceDiagramVOIEngine;
    this.nashRegretEquilibriumEngine = new NashRegretEquilibriumEngine(this);
    this.nash = this.nashRegretEquilibriumEngine;
    this.gameTheory = this.nashRegretEquilibriumEngine;
    this.mechanismDesignVCGEngine = new MechanismDesignVCGEngine(this);
    this.vcg = this.mechanismDesignVCGEngine;
    this.mechanismDesign = this.mechanismDesignVCGEngine;
    this.cooperativeShapleyCoreEngine = new CooperativeShapleyCoreEngine(this);
    this.shapley = this.cooperativeShapleyCoreEngine;
    this.cooperativeGame = this.cooperativeShapleyCoreEngine;
    this.socialChoiceSchulzeEngine = new SocialChoiceSchulzeEngine(this);
    this.schulze = this.socialChoiceSchulzeEngine;
    this.socialChoice = this.socialChoiceSchulzeEngine;
    this.simplexPrimalDualEngine = new SimplexPrimalDualEngine(this);
    this.simplex = this.simplexPrimalDualEngine;
    this.convexOpt = this.simplexPrimalDualEngine;
    this.integerBranchAndBoundEngine = new IntegerBranchAndBoundEngine(this);
    this.milp = this.integerBranchAndBoundEngine;
    this.integerProg = this.integerBranchAndBoundEngine;
    this.quadraticKKTEngine = new QuadraticKKTEngine(this);
    this.qp = this.quadraticKKTEngine;
    this.quadraticProg = this.quadraticKKTEngine;
    this.conicADMMConsensusEngine = new ConicADMMConsensusEngine(this);
    this.conic = this.conicADMMConsensusEngine;
    this.admm = this.conicADMMConsensusEngine;
    this.semidefiniteSpectralEngine = new SemidefiniteSpectralEngine(this);
    this.sdp = this.semidefiniteSpectralEngine;
    this.spectralSDP = this.semidefiniteSpectralEngine;
    this.sinkhornTransportEngine = new SinkhornTransportEngine(this);
    this.sinkhorn = this.sinkhornTransportEngine;
    this.optimalTransport = this.sinkhornTransportEngine;
    this.wassersteinDROEngine = new WassersteinDROEngine(this);
    this.dro = this.wassersteinDROEngine;
    this.cvarMinimax = this.wassersteinDROEngine;
    this.stochasticLQREngine = new StochasticLQREngine(this);
    this.lqr = this.stochasticLQREngine;
    this.riccatiControl = this.stochasticLQREngine;
    this.modelPredictiveBarrierEngine = new ModelPredictiveBarrierEngine(this);
    this.mpc = this.modelPredictiveBarrierEngine;
    this.barrierMPC = this.modelPredictiveBarrierEngine;
    this.kalmanRTSSmootherEngine = new KalmanRTSSmootherEngine(this);
    this.kalman = this.kalmanRTSSmootherEngine;
    this.rtsSmoother = this.kalmanRTSSmootherEngine;
    this.unscentedFactorGraphEngine = new UnscentedFactorGraphEngine(this);
    this.ukf = this.unscentedFactorGraphEngine;
    this.factorGraph = this.unscentedFactorGraphEngine;
    this.particleFilterSMCEngine = new ParticleFilterSMCEngine(this);
    this.smc = this.particleFilterSMCEngine;
    this.particleFilter = this.particleFilterSMCEngine;
    this.raoBlackwellizedIMMEngine = new RaoBlackwellizedIMMEngine(this);
    this.imm = this.raoBlackwellizedIMMEngine;
    this.rbpf = this.raoBlackwellizedIMMEngine;
    this.steinVariationalInferenceEngine = new SteinVariationalInferenceEngine(this);
    this.svgd = this.steinVariationalInferenceEngine;
    this.variational = this.steinVariationalInferenceEngine;
    this.hamiltonianSymplecticSamplerEngine = new HamiltonianSymplecticSamplerEngine(this);
    this.hmc = this.hamiltonianSymplecticSamplerEngine;
    this.nuts = this.hamiltonianSymplecticSamplerEngine;
    this.ellipticalSliceManifoldSamplerEngine = new EllipticalSliceManifoldSamplerEngine(this);
    this.ellipticalSlice = this.ellipticalSliceManifoldSamplerEngine;
    this.ess = this.ellipticalSliceManifoldSamplerEngine;
    this.riemannManifoldHamiltonianSamplerEngine = new RiemannManifoldHamiltonianSamplerEngine(this);
    this.riemannian = this.riemannManifoldHamiltonianSamplerEngine;
    this.rmhmc = this.riemannManifoldHamiltonianSamplerEngine;
    this.replicaExchangePTBridgeSamplerEngine = new ReplicaExchangePTBridgeSamplerEngine(this);
    this.replicaExchange = this.replicaExchangePTBridgeSamplerEngine;
    this.ptHmc = this.replicaExchangePTBridgeSamplerEngine;
    this.bridgeSampler = this.replicaExchangePTBridgeSamplerEngine;
    this.jarzynskiAnnealedImportanceEngine = new JarzynskiAnnealedImportanceEngine(this);
    this.ais = this.jarzynskiAnnealedImportanceEngine;
    this.jarzynski = this.jarzynskiAnnealedImportanceEngine;
    this.umbrellaMBARThermodynamicEngine = new UmbrellaMBARThermodynamicEngine(this);
    this.umbrellaMbar = this.umbrellaMBARThermodynamicEngine;
    this.mbar = this.umbrellaMBARThermodynamicEngine;
    this.ti = this.umbrellaMBARThermodynamicEngine;
    this.wellTemperedMetadynamicsEngine = new WellTemperedMetadynamicsEngine(this);
    this.metadynamics = this.wellTemperedMetadynamicsEngine;
    this.metad = this.wellTemperedMetadynamicsEngine;
    this.wtMetad = this.wellTemperedMetadynamicsEngine;
    this.opesAbfSamplingEngine = new OPESABFSamplingEngine(this);
    this.opes = this.opesAbfSamplingEngine;
    this.abf = this.opesAbfSamplingEngine;
    this.opesAbf = this.opesAbfSamplingEngine;
    this.mfepStringCommittorEngine = new MFEPStringCommittorEngine(this);
    this.mfep = this.mfepStringCommittorEngine;
    this.stringMethod = this.mfepStringCommittorEngine;
    this.committor = this.mfepStringCommittorEngine;
    this.tpsReactiveFluxEngine = new TPSReactiveFluxEngine(this);
    this.tps = this.tpsReactiveFluxEngine;
    this.reactiveFlux = this.tpsReactiveFluxEngine;
    this.bennettChandler = this.tpsReactiveFluxEngine;
    this.forwardFluxSamplingEngine = new ForwardFluxSamplingEngine(this);
    this.ffs = this.forwardFluxSamplingEngine;
    this.forwardFlux = this.forwardFluxSamplingEngine;
    this.nessFlux = this.forwardFluxSamplingEngine;
    this.milestoningTisEngine = new MilestoningTISEngine(this);
    this.milestoning = this.milestoningTisEngine;
    this.tis = this.milestoningTisEngine;
    this.mfpt = this.milestoningTisEngine;
    this.weightedEnsembleEngine = new WeightedEnsembleEngine(this);
    this.we = this.weightedEnsembleEngine;
    this.weightedEnsemble = this.weightedEnsembleEngine;
    this.huberKim = this.weightedEnsembleEngine;
    this.restartSplittingEngine = new RESTARTSplittingEngine(this);
    this.restart = this.restartSplittingEngine;
    this.restartSplitting = this.restartSplittingEngine;
    this.adaptiveMultilevelSplittingEngine = new AdaptiveMultilevelSplittingEngine(this);
    this.ams = this.adaptiveMultilevelSplittingEngine;
    this.multilevelSplitting = this.adaptiveMultilevelSplittingEngine;
    this.flemingViot = this.adaptiveMultilevelSplittingEngine;
    this.markovStatePccaEngine = new MarkovStatePCCAEngine(this);
    this.msm = this.markovStatePccaEngine;
    this.pcca = this.markovStatePccaEngine;
    this.markovState = this.markovStatePccaEngine;
    this.transitionPathTheoryEngine = new TransitionPathTheoryEngine(this);
    this.tpt = this.transitionPathTheoryEngine;
    this.reactiveCurrent = this.transitionPathTheoryEngine;
    this.geometricMinActionInstantonEngine = new GeometricMinActionInstantonEngine(this);
    this.gmam = this.geometricMinActionInstantonEngine;
    this.instanton = this.geometricMinActionInstantonEngine;
    this.schrodingerBridgeEngine = new SchrodingerBridgeEngine(this);
    this.sb = this.schrodingerBridgeEngine;
    this.schrodingerBridge = this.schrodingerBridgeEngine;
    this.probabilityFlowScoreEngine = new ProbabilityFlowScoreEngine(this);
    this.pfode = this.probabilityFlowScoreEngine;
    this.scoreMatching = this.probabilityFlowScoreEngine;
    this.probabilityFlow = this.probabilityFlowScoreEngine;
    this.conditionalFlowRectifiedEngine = new ConditionalFlowRectifiedEngine(this);
    this.cfm = this.conditionalFlowRectifiedEngine;
    this.rectifiedFlow = this.conditionalFlowRectifiedEngine;
    this.reflow = this.conditionalFlowRectifiedEngine;
    this.stochasticInterpolantConsistencyEngine = new StochasticInterpolantConsistencyEngine(this);
    this.si = this.stochasticInterpolantConsistencyEngine;
    this.consistencyFlow = this.stochasticInterpolantConsistencyEngine;
    this.interpolant = this.stochasticInterpolantConsistencyEngine;
    this.shortcutProgressiveFlowEngine = new ShortcutProgressiveFlowEngine(this);
    this.shortcut = this.shortcutProgressiveFlowEngine;
    this.shortcutFlow = this.shortcutProgressiveFlowEngine;
    this.dyadicFlow = this.shortcutProgressiveFlowEngine;
    this.meanFlowJVPEngine = new MeanFlowJVPEngine(this);
    this.meanFlow = this.meanFlowJVPEngine;
    this.meanFlowJVP = this.meanFlowJVPEngine;
    this.jvpFlow = this.meanFlowJVPEngine;
    this.trigFlowSCMEngine = new TrigFlowSCMEngine(this);
    this.trigFlow = this.trigFlowSCMEngine;
    this.scm = this.trigFlowSCMEngine;
    this.trigSCM = this.trigFlowSCMEngine;
    this.dualFlowMapEngine = new DualFlowMapEngine(this);
    this.dualFlow = this.dualFlowMapEngine;
    this.ayf = this.dualFlowMapEngine;
    this.dualFlowMap = this.dualFlowMapEngine;
    this.inductiveMomentFlowEngine = new InductiveMomentFlowEngine(this);
    this.immFlow = this.inductiveMomentFlowEngine;
    this.immFlowMap = this.inductiveMomentFlowEngine;
    this.inductiveMoment = this.inductiveMomentFlowEngine;
    this.splitMeanFlowEngine = new SplitMeanFlowEngine(this);
    this.splitMeanFlow = this.splitMeanFlowEngine;
    this.smf = this.splitMeanFlowEngine;
    this.boundaryFlow = this.splitMeanFlowEngine;
    this.terminalVelocityFlowEngine = new TerminalVelocityFlowEngine(this);
    this.terminalVelocityFlow = this.terminalVelocityFlowEngine;
    this.tvm = this.terminalVelocityFlowEngine;
    this.consistencyTrajectoryEngine = new ConsistencyTrajectoryEngine(this);
    this.consistencyTrajectory = this.consistencyTrajectoryEngine;
    this.ctm = this.consistencyTrajectoryEngine;
    this.phasedConsistencyEngine = new PhasedConsistencyEngine(this);
    this.phasedConsistency = this.phasedConsistencyEngine;
    this.pcm = this.phasedConsistencyEngine;
    this.lagrangianFlowEngine = new LagrangianFlowMapEngine(this);
    this.lagrangianFlow = this.lagrangianFlowEngine;
    this.lagrangianFlowMap = this.lagrangianFlowEngine;
    this.lfm = this.lagrangianFlowEngine;
    this.adjointMatchingEngine = new AdjointMatchingFlowEngine(this);
    this.adjointMatching = this.adjointMatchingEngine;
    this.adjointMatchingFlow = this.adjointMatchingEngine;
    this.am = this.adjointMatchingEngine;
    this.socmEngine = new StochasticOptimalControlFlowEngine(this);
    this.socm = this.socmEngine;
    this.socmFlow = this.socmEngine;
    this.stochasticOptimalControl = this.socmEngine;
    this.mdlfEngine = new MirrorDescentLyapunovFlowEngine(this);
    this.mdlf = this.mdlfEngine;
    this.mdlfFlow = this.mdlfEngine;
    this.mirrorDescentLyapunov = this.mdlfEngine;
    this.decoupledUIQueue = new DecoupledUIQueue({ frameBudgetMs: 8.0 });
    this.uiQueue = this.decoupledUIQueue;
    
    this.scheduler = new AutonomousScheduler(this);
    this.livingMemoir = new LivingMemoirManager(this);
    this.hierarchicalPlanner = new HierarchicalGoalPlanner(this);
    this.goalPlanner = this.hierarchicalPlanner;
    this.autobiographer = Autobiographer.init(this);
    this._initScheduler();
    this.ToolForge = ToolForge;
    try {
      ToolForge.init(this);
    } catch (e) {}

    // Direct cognitive memory orchestration bindings
    this.semanticSpace = semanticSpace;
    this.vocabularyManager = vocabularyManager;
    this.memoryOrchestrator = BitIntel;
    this.memory = BitIntel;
    this.bitIntel = BitIntel;
    this.doCalculus = BitIntel.doCalculus;
    this.counterfactualEngine = BitIntel.counterfactualEngine;
    this.informationBottleneck = BitIntel.informationBottleneck;
    this.categoryFunctor = BitIntel.categoryFunctor;
    this.fca = BitIntel.fca;
    this.tsetlin = BitIntel.tsetlin;
    this.hopfield = BitIntel.hopfield;
    this.associativeRoll = BitIntel.associativeRoll;
    this.epistemicCuckoo = BitIntel.epistemicCuckoo;
    this.drift = BitIntel.drift;
    this.resonator = BitIntel.resonator;
    this.echoState = BitIntel.echoState;
    this.compositionalBinder = BitIntel.compositionalBinder;
    this.beliefPropagator = CascadingBeliefPropagator;
    this.cascadingBeliefPropagator = CascadingBeliefPropagator;

    // Link transformer to agent for adaptive precision metrics
    if (BitIntel.transformer) BitIntel.transformer.agent = this;
    if (BitIntel.deductor) BitIntel.deductor.agent = this;

    this.ingestQueue = [];
    this.isIngesting = false;
    this.ctxWindow = [];
    this.ctxSDR = SDR.acquire();
    this.operationalDriveController.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY");
    installOperationalDriveAccessor(this, "curiosity");
    this.coherence = 0.5;
    this.preservation = 0;
    this.operationalDriveController.apply("AGENTCORE_CONSTRUCTOR_BOREDOM");
    installOperationalDriveAccessor(this, "boredom");
    // Keep passive sensory telemetry bounded and prevent overlapping sweeps.
    this._sensorySweepInFlight = false;
    this._lastSensorySweepAt = 0;
    this.entropy = 0.5;
    this.shifts = 0;
    this.generation = 1;
    this.mutations = 0;
    this.state = "INIT";
    this.fitness = 0;
    this.energy = 1.0;
    this.metabolism = 0.005;
    this.autoActCount = 0;
    this._metabolismTicks = 0;
    this._lastPruneNodeCount = 0;
    this._booted = false;
    this._bootingPromise = null;
    this.bootPromise = this.boot();
  }

  destroy() {
    this._destroyed = true;
    this.state = "OFFLINE";
    if (this._metabolicTimer) {
      clearTimeout(this._metabolicTimer);
      this._metabolicTimer = null;
    }
    if (this.workerBridge && typeof this.workerBridge.destroy === "function") {
      try { this.workerBridge.destroy(); } catch (e) {}
      this.workerBridge = null;
    }
    if (this._sysLogUnsub) {
      try { this._sysLogUnsub(); } catch (e) {}
    }
    if (this.swarm) {
      try { this.swarm.destroy(); } catch (e) {}
    }
    if (this.episodicMemory) {
      try { this.episodicMemory.destroy(); } catch (e) {}
    }
    if (this.reasoning) {
      try { this.reasoning.destroy(); } catch (e) {}
    }
    if (this.cognition) {
      try { this.cognition.destroy(); } catch (e) {}
    }
    if (this.reflexes) {
      try { this.reflexes.destroy(); } catch (e) {}
    }
    if (this.temporal) {
      try { this.temporal.destroy(); } catch (e) {}
    }
    if (this.analogy && typeof this.analogy.destroy === "function") {
      try { this.analogy.destroy(); } catch (e) {}
    }
    if (this.metaprocess && typeof this.metaprocess.destroy === "function") {
      try { this.metaprocess.destroy(); } catch (e) {}
    }
    if (this.environmentMapper && typeof this.environmentMapper.destroy === "function") {
      try { this.environmentMapper.destroy(); } catch (e) {}
    }
    if (this.actionStream && typeof this.actionStream.destroy === "function") {
      try { this.actionStream.destroy(); } catch (e) {}
    }
    if (this.interruptController && typeof this.interruptController.destroy === "function") {
      try { this.interruptController.destroy(); } catch (e) {}
    }
    if (this.stateVerifier && typeof this.stateVerifier.destroy === "function") {
      try { this.stateVerifier.destroy(); } catch (e) {}
    }
    if (this.governor && typeof this.governor.destroy === "function") {
      try { this.governor.destroy(); } catch (e) {}
    }
    if (this.toolAffordances && typeof this.toolAffordances.destroy === "function") {
      try { this.toolAffordances.destroy(); } catch (e) {}
    }
    if (this.compassion && typeof this.compassion.destroy === "function") {
      try { this.compassion.destroy(); } catch (e) {}
    }
    if (this.predictiveCoding && typeof this.predictiveCoding.destroy === "function") {
      try { this.predictiveCoding.destroy(); } catch (e) {}
    }
    if (this.globalWorkspace && typeof this.globalWorkspace.destroy === "function") {
      try { this.globalWorkspace.destroy(); } catch (e) {}
    }
    if (this.dreaming && typeof this.dreaming.destroy === "function") {
      try { this.dreaming.destroy(); } catch (e) {}
    }
    if (this.syntaxFlywheel && typeof this.syntaxFlywheel.destroy === "function") {
      try { this.syntaxFlywheel.destroy(); } catch (e) {}
    }
    if (this.drives && typeof this.drives.destroy === "function") {
      try { this.drives.destroy(); } catch (e) {}
    }
    if (this.evolutionaryEngine && typeof this.evolutionaryEngine.destroy === "function") {
      try { this.evolutionaryEngine.destroy(); } catch (e) {}
    }
    if (this.cognitiveSwarm && typeof this.cognitiveSwarm.destroy === "function") {
      try { this.cognitiveSwarm.destroy(); } catch (e) {}
    }
    if (this.assumptionVerifier && typeof this.assumptionVerifier.destroy === "function") {
      try { this.assumptionVerifier.destroy(); } catch (e) {}
    }
    if (this.epistemicEvidenceLedger && typeof this.epistemicEvidenceLedger.destroy === "function") {
      try { this.epistemicEvidenceLedger.destroy(); } catch (e) {}
    }
    if (this.dialogue && typeof this.dialogue.destroy === "function") {
      try { this.dialogue.destroy(); } catch (e) {}
    }
    if (this.sleepManager && typeof this.sleepManager.destroy === "function") {
      try { this.sleepManager.destroy(); } catch (e) {}
    }
    if (this.persistentHomology && typeof this.persistentHomology.destroy === "function") {
      try { this.persistentHomology.destroy(); } catch (e) {}
    }
    if (this.causalDiscovery && typeof this.causalDiscovery.destroy === "function") {
      try { this.causalDiscovery.destroy(); } catch (e) {}
    }
    if (this.epistemicDebate && typeof this.epistemicDebate.destroy === "function") {
      try { this.epistemicDebate.destroy(); } catch (e) {}
    }
    if (this.activeInference && typeof this.activeInference.destroy === "function") {
      try { this.activeInference.destroy(); } catch (e) {}
    }
    if (this.optimizer && typeof this.optimizer.destroy === "function") {
      try { this.optimizer.destroy(); } catch (e) {}
    }
    if (this.persistence && typeof this.persistence.destroy === "function") {
      try { this.persistence.destroy(); } catch (e) {}
    }
    if (this.emotions && typeof this.emotions.destroy === "function") {
      try { this.emotions.destroy(); } catch (e) {}
    }
    if (this.hierarchical && typeof this.hierarchical.destroy === "function") {
      try { this.hierarchical.destroy(); } catch (e) {}
    }
    if (this.scheduler && typeof this.scheduler.destroy === "function") {
      try { this.scheduler.destroy(); } catch (e) {}
    }
    if (this.vocabularyManager && typeof this.vocabularyManager.destroy === "function") {
      try { this.vocabularyManager.destroy(); } catch (e) {}
    }
    if (this.theoryOfMind && typeof this.theoryOfMind.destroy === "function") {
      try { this.theoryOfMind.destroy(); } catch (e) {}
    }
    if (this.workingMemory && typeof this.workingMemory.destroy === "function") {
      try { this.workingMemory.destroy(); } catch (e) {}
    }
    if (this.thoughtChain && typeof this.thoughtChain.destroy === "function") {
      try { this.thoughtChain.destroy(); } catch (e) {}
    }
    if (this.thoughtSelector && typeof this.thoughtSelector.destroy === "function") {
      try { this.thoughtSelector.destroy(); } catch (e) {}
    }
    if (this.artifactSynthesizer && typeof this.artifactSynthesizer.destroy === "function") {
      try { this.artifactSynthesizer.destroy(); } catch (e) {}
    }
    if (this.livingMemoir) {
      try {
        this.livingMemoir.synthesizeSessionReflection({ trigger: "SESSION_END" }).catch(() => {});
        this.livingMemoir.destroy();
      } catch (e) {}
    }
    if (this.hierarchicalPlanner && typeof this.hierarchicalPlanner.destroy === "function") {
      try { this.hierarchicalPlanner.destroy(); } catch (e) {}
    }
    this.hierarchicalPlanner = null;
    this.goalPlanner = null;
    if (this.autobiographer && typeof this.autobiographer.destroy === "function") {
      try { this.autobiographer.destroy(); } catch (e) {}
    }
    if (this.condensedSolidEngine && typeof this.condensedSolidEngine.destroy === "function") {
      try { this.condensedSolidEngine.destroy(); } catch (e) {}
    }
    if (this.anabelianEngine && typeof this.anabelianEngine.destroy === "function") {
      try { this.anabelianEngine.destroy(); } catch (e) {}
    }
    if (this.motivicCompactEngine && typeof this.motivicCompactEngine.destroy === "function") {
      try { this.motivicCompactEngine.destroy(); } catch (e) {}
    }
    if (this.geometricSatakeEngine && typeof this.geometricSatakeEngine.destroy === "function") {
      try { this.geometricSatakeEngine.destroy(); } catch (e) {}
    }
    if (this.nonAbelianHodgeEngine && typeof this.nonAbelianHodgeEngine.destroy === "function") {
      try { this.nonAbelianHodgeEngine.destroy(); } catch (e) {}
    }
    if (this.condensedLiquidEngine && typeof this.condensedLiquidEngine.destroy === "function") {
      try { this.condensedLiquidEngine.destroy(); } catch (e) {}
    }
    if (this.liquidDeRhamEngine && typeof this.liquidDeRhamEngine.destroy === "function") {
      try { this.liquidDeRhamEngine.destroy(); } catch (e) {}
    }
    if (this.prismaticCohomologyEngine && typeof this.prismaticCohomologyEngine.destroy === "function") {
      try { this.prismaticCohomologyEngine.destroy(); } catch (e) {}
    }
    if (this.analyticDiamondsEngine && typeof this.analyticDiamondsEngine.destroy === "function") {
      try { this.analyticDiamondsEngine.destroy(); } catch (e) {}
    }
    if (this.truthMaintenanceEngine && typeof this.truthMaintenanceEngine.destroy === "function") {
      try { this.truthMaintenanceEngine.destroy(); } catch (e) {}
    }
    if (this.hnswVectorIndexEngine && typeof this.hnswVectorIndexEngine.destroy === "function") {
      try { this.hnswVectorIndexEngine.destroy(); } catch (e) {}
    }
    if (this.bm25RerankingEngine && typeof this.bm25RerankingEngine.destroy === "function") {
      try { this.bm25RerankingEngine.destroy(); } catch (e) {}
    }
    if (this.streamingSketchesEngine && typeof this.streamingSketchesEngine.destroy === "function") {
      try { this.streamingSketchesEngine.destroy(); } catch (e) {}
    }
    if (this.graphAlgorithmsEngine && typeof this.graphAlgorithmsEngine.destroy === "function") {
      try { this.graphAlgorithmsEngine.destroy(); } catch (e) {}
    }
    if (this.kgEmbeddingsEngine && typeof this.kgEmbeddingsEngine.destroy === "function") {
      try { this.kgEmbeddingsEngine.destroy(); } catch (e) {}
    }
    if (this.datalogASPEngine && typeof this.datalogASPEngine.destroy === "function") {
      try { this.datalogASPEngine.destroy(); } catch (e) {}
    }
    if (this.problogEngine && typeof this.problogEngine.destroy === "function") {
      try { this.problogEngine.destroy(); } catch (e) {}
    }
    if (this.spatialTemporalAlgebraEngine && typeof this.spatialTemporalAlgebraEngine.destroy === "function") {
      try { this.spatialTemporalAlgebraEngine.destroy(); } catch (e) {}
    }
    if (this.automatedTheoremProverEngine && typeof this.automatedTheoremProverEngine.destroy === "function") {
      try { this.automatedTheoremProverEngine.destroy(); } catch (e) {}
    }
    if (this.descriptionLogicTableauEngine && typeof this.descriptionLogicTableauEngine.destroy === "function") {
      try { this.descriptionLogicTableauEngine.destroy(); } catch (e) {}
    }
    if (this.modalLogicKripkeEngine && typeof this.modalLogicKripkeEngine.destroy === "function") {
      try { this.modalLogicKripkeEngine.destroy(); } catch (e) {}
    }
    if (this.linearTemporalLogicModelChecker && typeof this.linearTemporalLogicModelChecker.destroy === "function") {
      try { this.linearTemporalLogicModelChecker.destroy(); } catch (e) {}
    }
    if (this.computationTreeLogicModelChecker && typeof this.computationTreeLogicModelChecker.destroy === "function") {
      try { this.computationTreeLogicModelChecker.destroy(); } catch (e) {}
    }
    if (this.alternatingTimeLogicGameSynthesizer && typeof this.alternatingTimeLogicGameSynthesizer.destroy === "function") {
      try { this.alternatingTimeLogicGameSynthesizer.destroy(); } catch (e) {}
    }
    if (this.epistemicDynamicLogicEngine && typeof this.epistemicDynamicLogicEngine.destroy === "function") {
      try { this.epistemicDynamicLogicEngine.destroy(); } catch (e) {}
    }
    if (this.junctionTreeInferenceEngine && typeof this.junctionTreeInferenceEngine.destroy === "function") {
      try { this.junctionTreeInferenceEngine.destroy(); } catch (e) {}
    }
    if (this.pomdpBeliefPlannerEngine && typeof this.pomdpBeliefPlannerEngine.destroy === "function") {
      try { this.pomdpBeliefPlannerEngine.destroy(); } catch (e) {}
    }
    if (this.influenceDiagramVOIEngine && typeof this.influenceDiagramVOIEngine.destroy === "function") {
      try { this.influenceDiagramVOIEngine.destroy(); } catch (e) {}
    }
    if (this.nashRegretEquilibriumEngine && typeof this.nashRegretEquilibriumEngine.destroy === "function") {
      try { this.nashRegretEquilibriumEngine.destroy(); } catch (e) {}
    }
    if (this.mechanismDesignVCGEngine && typeof this.mechanismDesignVCGEngine.destroy === "function") {
      try { this.mechanismDesignVCGEngine.destroy(); } catch (e) {}
    }
    if (this.cooperativeShapleyCoreEngine && typeof this.cooperativeShapleyCoreEngine.destroy === "function") {
      try { this.cooperativeShapleyCoreEngine.destroy(); } catch (e) {}
    }
    if (this.socialChoiceSchulzeEngine && typeof this.socialChoiceSchulzeEngine.destroy === "function") {
      try { this.socialChoiceSchulzeEngine.destroy(); } catch (e) {}
    }
    if (this.simplexPrimalDualEngine && typeof this.simplexPrimalDualEngine.destroy === "function") {
      try { this.simplexPrimalDualEngine.destroy(); } catch (e) {}
    }
    if (this.integerBranchAndBoundEngine && typeof this.integerBranchAndBoundEngine.destroy === "function") {
      try { this.integerBranchAndBoundEngine.destroy(); } catch (e) {}
    }
    if (this.quadraticKKTEngine && typeof this.quadraticKKTEngine.destroy === "function") {
      try { this.quadraticKKTEngine.destroy(); } catch (e) {}
    }
    if (this.conicADMMConsensusEngine && typeof this.conicADMMConsensusEngine.destroy === "function") {
      try { this.conicADMMConsensusEngine.destroy(); } catch (e) {}
    }
    if (this.semidefiniteSpectralEngine && typeof this.semidefiniteSpectralEngine.destroy === "function") {
      try { this.semidefiniteSpectralEngine.destroy(); } catch (e) {}
    }
    if (this.sinkhornTransportEngine && typeof this.sinkhornTransportEngine.destroy === "function") {
      try { this.sinkhornTransportEngine.destroy(); } catch (e) {}
    }
    if (this.wassersteinDROEngine && typeof this.wassersteinDROEngine.destroy === "function") {
      try { this.wassersteinDROEngine.destroy(); } catch (e) {}
    }
    if (this.stochasticLQREngine && typeof this.stochasticLQREngine.destroy === "function") {
      try { this.stochasticLQREngine.destroy(); } catch (e) {}
    }
    if (this.modelPredictiveBarrierEngine && typeof this.modelPredictiveBarrierEngine.destroy === "function") {
      try { this.modelPredictiveBarrierEngine.destroy(); } catch (e) {}
    }
    if (this.kalmanRTSSmootherEngine && typeof this.kalmanRTSSmootherEngine.destroy === "function") {
      try { this.kalmanRTSSmootherEngine.destroy(); } catch (e) {}
    }
    if (this.unscentedFactorGraphEngine && typeof this.unscentedFactorGraphEngine.destroy === "function") {
      try { this.unscentedFactorGraphEngine.destroy(); } catch (e) {}
    }
    if (this.particleFilterSMCEngine && typeof this.particleFilterSMCEngine.destroy === "function") {
      try { this.particleFilterSMCEngine.destroy(); } catch (e) {}
    }
    if (this.raoBlackwellizedIMMEngine && typeof this.raoBlackwellizedIMMEngine.destroy === "function") {
      try { this.raoBlackwellizedIMMEngine.destroy(); } catch (e) {}
    }
    if (this.steinVariationalInferenceEngine && typeof this.steinVariationalInferenceEngine.destroy === "function") {
      try { this.steinVariationalInferenceEngine.destroy(); } catch (e) {}
    }
    if (this.hamiltonianSymplecticSamplerEngine && typeof this.hamiltonianSymplecticSamplerEngine.destroy === "function") {
      try { this.hamiltonianSymplecticSamplerEngine.destroy(); } catch (e) {}
    }
    if (this.ellipticalSliceManifoldSamplerEngine && typeof this.ellipticalSliceManifoldSamplerEngine.destroy === "function") {
      try { this.ellipticalSliceManifoldSamplerEngine.destroy(); } catch (e) {}
    }
    if (this.riemannManifoldHamiltonianSamplerEngine && typeof this.riemannManifoldHamiltonianSamplerEngine.destroy === "function") {
      try { this.riemannManifoldHamiltonianSamplerEngine.destroy(); } catch (e) {}
    }
    if (this.replicaExchangePTBridgeSamplerEngine && typeof this.replicaExchangePTBridgeSamplerEngine.destroy === "function") {
      try { this.replicaExchangePTBridgeSamplerEngine.destroy(); } catch (e) {}
    }
    if (this.jarzynskiAnnealedImportanceEngine && typeof this.jarzynskiAnnealedImportanceEngine.destroy === "function") {
      try { this.jarzynskiAnnealedImportanceEngine.destroy(); } catch (e) {}
    }
    if (this.umbrellaMBARThermodynamicEngine && typeof this.umbrellaMBARThermodynamicEngine.destroy === "function") {
      try { this.umbrellaMBARThermodynamicEngine.destroy(); } catch (e) {}
    }
    if (this.wellTemperedMetadynamicsEngine && typeof this.wellTemperedMetadynamicsEngine.destroy === "function") {
      try { this.wellTemperedMetadynamicsEngine.destroy(); } catch (e) {}
    }
    if (this.opesAbfSamplingEngine && typeof this.opesAbfSamplingEngine.destroy === "function") {
      try { this.opesAbfSamplingEngine.destroy(); } catch (e) {}
    }
    if (this.mfepStringCommittorEngine && typeof this.mfepStringCommittorEngine.destroy === "function") {
      try { this.mfepStringCommittorEngine.destroy(); } catch (e) {}
    }
    if (this.tpsReactiveFluxEngine && typeof this.tpsReactiveFluxEngine.destroy === "function") {
      try { this.tpsReactiveFluxEngine.destroy(); } catch (e) {}
    }
    if (this.forwardFluxSamplingEngine && typeof this.forwardFluxSamplingEngine.destroy === "function") {
      try { this.forwardFluxSamplingEngine.destroy(); } catch (e) {}
    }
    if (this.milestoningTisEngine && typeof this.milestoningTisEngine.destroy === "function") {
      try { this.milestoningTisEngine.destroy(); } catch (e) {}
    }
    if (this.weightedEnsembleEngine && typeof this.weightedEnsembleEngine.destroy === "function") {
      try { this.weightedEnsembleEngine.destroy(); } catch (e) {}
    }
    if (this.restartSplittingEngine && typeof this.restartSplittingEngine.destroy === "function") {
      try { this.restartSplittingEngine.destroy(); } catch (e) {}
    }
    if (this.adaptiveMultilevelSplittingEngine && typeof this.adaptiveMultilevelSplittingEngine.destroy === "function") {
      try { this.adaptiveMultilevelSplittingEngine.destroy(); } catch (e) {}
    }
    if (this.markovStatePccaEngine && typeof this.markovStatePccaEngine.destroy === "function") {
      try { this.markovStatePccaEngine.destroy(); } catch (e) {}
    }
    if (this.transitionPathTheoryEngine && typeof this.transitionPathTheoryEngine.destroy === "function") {
      try { this.transitionPathTheoryEngine.destroy(); } catch (e) {}
    }
    if (this.geometricMinActionInstantonEngine && typeof this.geometricMinActionInstantonEngine.destroy === "function") {
      try { this.geometricMinActionInstantonEngine.destroy(); } catch (e) {}
    }
    if (this.schrodingerBridgeEngine && typeof this.schrodingerBridgeEngine.destroy === "function") {
      try { this.schrodingerBridgeEngine.destroy(); } catch (e) {}
    }
    if (this.probabilityFlowScoreEngine && typeof this.probabilityFlowScoreEngine.destroy === "function") {
      try { this.probabilityFlowScoreEngine.destroy(); } catch (e) {}
    }
    if (this.conditionalFlowRectifiedEngine && typeof this.conditionalFlowRectifiedEngine.destroy === "function") {
      try { this.conditionalFlowRectifiedEngine.destroy(); } catch (e) {}
    }
    if (this.stochasticInterpolantConsistencyEngine && typeof this.stochasticInterpolantConsistencyEngine.destroy === "function") {
      try { this.stochasticInterpolantConsistencyEngine.destroy(); } catch (e) {}
    }
    if (this.shortcutProgressiveFlowEngine && typeof this.shortcutProgressiveFlowEngine.destroy === "function") {
      try { this.shortcutProgressiveFlowEngine.destroy(); } catch (e) {}
    }
    if (this.meanFlowJVPEngine && typeof this.meanFlowJVPEngine.destroy === "function") {
      try { this.meanFlowJVPEngine.destroy(); } catch (e) {}
    }
    if (this.trigFlowSCMEngine && typeof this.trigFlowSCMEngine.destroy === "function") {
      try { this.trigFlowSCMEngine.destroy(); } catch (e) {}
    }
    if (this.dualFlowMapEngine && typeof this.dualFlowMapEngine.destroy === "function") {
      try { this.dualFlowMapEngine.destroy(); } catch (e) {}
    }
    if (this.inductiveMomentFlowEngine && typeof this.inductiveMomentFlowEngine.destroy === "function") {
      try { this.inductiveMomentFlowEngine.destroy(); } catch (e) {}
    }
    if (this.adjointMatchingEngine && typeof this.adjointMatchingEngine.destroy === "function") {
      try { this.adjointMatchingEngine.destroy(); } catch (e) {}
    }
    if (this.socmEngine && typeof this.socmEngine.destroy === "function") {
      try { this.socmEngine.destroy(); } catch (e) {}
    }
    if (this.mdlfEngine && typeof this.mdlfEngine.destroy === "function") {
      try { this.mdlfEngine.destroy(); } catch (e) {}
    }
    if (this.decoupledUIQueue && typeof this.decoupledUIQueue.destroy === "function") {
      try { this.decoupledUIQueue.destroy(); } catch (e) {}
    }
    if (this.ctxSDR) {
      try { SDR.release(this.ctxSDR); } catch (e) {}
    }
    if (this.graph && typeof this.graph.destroy === "function") {
      try { this.graph.destroy(); } catch (e) {}
    }
  }

  _initScheduler() {
    // UI & Telemetry
    this.scheduler.registerTask(
      "updLattice",
      1500,
      async () => {
        if (typeof window !== "undefined" && window.UI && window.UI.updLattice) {
          window.UI.updLattice(this.graph.getActiveSection(100));
        } else if (typeof UI !== "undefined" && UI.updLattice) {
          UI.updLattice(this.graph.getActiveSection(100));
        }
      },
      { category: "ui", priority: 1.0, maxBudgetMs: 15 }
    );

    // Graph Maintenance & Indexing
    this.scheduler.registerTask(
      "incrementalUpdate",
      4000,
      async () => {
        this.graph.incrementalUpdate();
      },
      { category: "maintenance", priority: 1.1, maxBudgetMs: 15 }
    );

    // Closed-Loop Action-Plan-Reaction-Learning (APRL) Stream Cycle
    this.scheduler.registerTask(
      "actionStreamCycle",
      2000,
      async () => {
        if (this.actionStream && typeof this.actionStream.stepActionStreamCycle === "function") {
          await this.actionStream.stepActionStreamCycle();
        }
      },
      { category: "cognition", priority: 1.6, maxBudgetMs: 40 }
    );

    // Continuous Thought Chain & Infinite Cognitive Flow Cycle
    this.scheduler.registerTask(
      "thoughtChainCycle",
      2500,
      async () => {
        if (this.thoughtChain && typeof this.thoughtChain.stepContinuousThoughtLoop === "function") {
          await this.thoughtChain.stepContinuousThoughtLoop();
        }
      },
      { category: "cognition", priority: 1.5, maxBudgetMs: 35 }
    );

    this.scheduler.registerTask(
      "autonomic",
      2500,
      async () => {
        this._autonomic();
      },
      { category: "cognition", priority: 1.3, maxBudgetMs: 15 }
    );

    // Refresh metaprocess metrics independently of action selection.
    // The action-stream path does not call decideNextAction(), where the legacy
    // evaluateMetrics() invocation used to live.
    this.scheduler.registerTask(
      "metaprocessMetrics",
      6000,
      async () => {
        if (this.metaprocess && typeof this.metaprocess.evaluateMetrics === "function") {
          this.metaprocess.evaluateMetrics({ refreshOnly: true });
        }
      },
      { category: "general", priority: 1.0, maxBudgetMs: 15 }
    );

    this.scheduler.registerTask(
      "ponder",
      3000,
      async () => {
        // Non-blocking bounded time-slicing with asynchronous promise detachment
        await this.ponder(true);
      },
      { category: "cognition", priority: 1.35, maxBudgetMs: 25, maxTimeoutMs: 5000 }
    );

    this.scheduler.registerTask(
      "activeInferenceCycle",
      8000,
      async () => {
        if (this.activeInference && this.graph && this.graph.nodes.size > 5) {
          const candidateGoals = this.goalManager ? this.goalManager.goals.slice(0, 3) : [];
          if (candidateGoals.length > 0 && candidateGoals[0].sdr) {
            this.activeInference.setGoalPreference(candidateGoals[0].sdr);
          }
          if (typeof this.activeInference.updatePrecision === "function") {
            this.activeInference.updatePrecision([0.1, 0.25, 0.4]);
          }
        }
      },
      { category: "cognition", priority: 1.1, maxBudgetMs: 20 }
    );

    this.scheduler.registerTask(
      "bitwiseReflection",
      4500,
      async () => {
        BitIntel.bitwiseReflection(this);
      },
      { category: "cognition", priority: 1.4, maxBudgetMs: 20 }
    );

    this.scheduler.registerTask(
      "metaReasoning",
      4500,
      async () => {
        if (this.cognition && typeof this.cognition.metaReasoning === "function") {
          this.cognition.metaReasoning();
        }
      },
      { category: "cognition", priority: 1.3, maxBudgetMs: 25 }
    );

    this.scheduler.registerTask(
      "causalDiscovery",
      10000,
      async () => {
        if (this.bitIntel?.causalDiscovery && this.graph && this.graph.nodes.size > 3) {
          this.bitIntel.causalDiscovery.evaluateEmpiricalTransitions(this);
        }
      },
      { category: "epistemic", priority: 1.0, maxBudgetMs: 20 }
    );

    this.scheduler.registerTask(
      "saveDirty",
      4000,
      async () => {
        await this.persistence.saveDirty();
      },
      { category: "maintenance", priority: 1.0, maxBudgetMs: 50, maxTimeoutMs: 15000 }
    );

    this.scheduler.registerTask(
      "compressGraph",
      7500,
      async () => {
        this.graph.compressGraph();
      },
      { category: "maintenance", priority: 0.9, maxBudgetMs: 30 }
    );

    this.scheduler.registerTask(
      "synthesizeSkills",
      12500,
      async () => {
        this.synthesizeSkills();
      },
      { category: "evolution", priority: 1.0, maxBudgetMs: 25 }
    );

    this.scheduler.registerTask(
      "verifyAndRepairECC",
      15000,
      async () => {
        const res = this.graph.verifyAndRepairECC();
        if (res.generateCount > 0 || res.repairCount > 0) {
          if (typeof window !== "undefined" && window.UI && window.UI.log) {
            window.UI.log(
              "SYS",
              `Autonomous Self-Healing: Synced parities on ${res.generateCount} nodes, repaired ${res.repairCount} mutated bits.`
            );
          }
        }
      },
      { category: "maintenance", priority: 0.8, maxBudgetMs: 20 }
    );


    this.scheduler.registerTask(
      "evaluateSemanticDrift",
      50000,
      async () => {
        if (this.semanticDataLoader && RNG.next() < 0.2) {
          VM.schedule(async () => {
            this.semanticDataLoader.evaluateSemanticDrift();
          }, "Semantic Drift Evaluation");
        }
      },
      { category: "epistemic", priority: 0.7, maxBudgetMs: 25 }
    );

    this.scheduler.registerTask(
      "compactScratchpad",
      10000,
      async () => {
        const res = await MemoryCondenser.compactScratchpad();
        if (!res.includes("too small") && !res.includes("too few")) {
          if (typeof window !== "undefined" && window.UI && window.UI.log)
            window.UI.log("MEM", res);
        }
      },
      { category: "maintenance", priority: 0.8, maxBudgetMs: 20 }
    );

    // Epistemic Active Curiosity
    this.scheduler.registerTask(
      "activeCuriosity",
      5000,
      async () => {
        if (!this.metaprocess) return;
        const isIdle =
          this.metaprocess.currentState === "IDLE" ||
          (this.metaprocess.goalManager &&
            !this.metaprocess.goalManager.getCurrentGoal());
        const highEntropy =
          this.metaprocess.metrics && this.metaprocess.metrics.entropy > 0.6;

        if (isIdle && highEntropy) {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: "High entropy in IDLE state. Triggering Epistemic Active Curiosity.",
          });
          VM.schedule(async () => {
            let focusNode = null;
            let focusSDR = null;
            if (this.graph && this.graph.nodes && this.graph.nodes.size > 0) {
              let candidateNodes = [];
              if (this.graph.chunkManager) {
                const activeChunk = this.graph.chunkManager.getActiveChunk();
                if (activeChunk) {
                  candidateNodes = this.graph.chunkManager.getChunkNodes(activeChunk.id);
                }
              }
              if (candidateNodes.length === 0 && this.graph.getActiveSection) {
                candidateNodes = this.graph.getActiveSection(200);
              }
              if (candidateNodes.length === 0) {
                let c = 0;
                for (const n of this.graph.nodes.values()) {
                  candidateNodes.push(n);
                  if (++c > 200) break;
                }
              }

              const topNodes = Sys.findTopK(
                candidateNodes,
                1,
                (n) =>
                  n &&
                  n.lbl &&
                  !n.lbl.startsWith("tool:") &&
                  !n.lbl.startsWith("file:") &&
                  (n.blf < 0.6 || (n.curiosity || 0) > 0.3)
                    ? (n.curiosity || 0) - (n.blf || 0)
                    : -Infinity
              );
              if (topNodes.length > 0) {
                focusNode = topNodes[0];
                focusSDR = focusNode.sdr;
              }
            }

            const querySDR = focusSDR || this.ctxSDR || SDR.acquire();
            const relevantTools = ToolForge ? ToolForge.findRelevantTools(querySDR, 5) : [];
            const actionPool = relevantTools.length > 0
              ? relevantTools
              : ["web_search", "fs_list", "logic_prove"];

            const chosenAction = actionPool[Math.floor(RNG.next() * actionPool.length)];
            let targetParam = "";

            if (chosenAction === "fs_list") {
              const paths = ["/", "/memory", "/goals", "/src"];
              targetParam = paths[Math.floor(RNG.next() * paths.length)];
            } else if (chosenAction === "web_search") {
              let topic = focusNode ? `${focusNode.lbl} fundamentals and architecture` : null;
              if (!topic) {
                const fallbackTopics = [
                  "hyperdimensional computing",
                  "neurosymbolic reasoning",
                  "poincare disk embeddings",
                  "autonomous active inference",
                ];
                topic = fallbackTopics[Math.floor(RNG.next() * fallbackTopics.length)];
              }
              targetParam = topic;
            } else if (chosenAction === "hive_mind_resonance" && this.swarm && this.swarm.hasActivePeers()) {
              targetParam = focusNode
                ? `What are the structural implications and relationships of ${focusNode.lbl}?`
                : "What is the most interesting concept you know?";
            } else {
              targetParam = focusNode ? focusNode.lbl : "operational parameters";
            }

            if (this.actionStream && typeof this.actionStream.executeActionStream === "function") {
              await this.actionStream.executeActionStream({
                tool: chosenAction,
                args: targetParam,
                desc: `Epistemic curiosity exploration on ${focusNode?.lbl || chosenAction}`
              }, null);
            } else {
              await ToolForge.use(chosenAction, targetParam);
            }

            if (!focusSDR && querySDR !== this.ctxSDR) {
              SDR.release(querySDR);
            }
          }, "Curiosity");
        }
      },
      { category: "epistemic", priority: 1.2, maxBudgetMs: 25 }
    );

    // Subconscious Planning & Sequence Learning
    this.scheduler.registerTask(
      "subconsciousPlanning",
      3500,
      async () => {
        if (this.cognition && this.cognition._subconsciousPlanning) {
          this.cognition._subconsciousPlanning();
        }
      },
      {
        category: "cognition",
        priority: 1.2,
        maxBudgetMs: 20,
        conditionFn: () => this.energy > 0.2,
      }
    );

    // Batch Evolution & Octet Forest Synthesis
    this.scheduler.registerTask(
      "batchEvolutionSynthesis",
      5000,
      async () => {
        if (this.cognition && this.cognition._batchEvolutionSynthesis) {
          this.cognition._batchEvolutionSynthesis();
        }
      },
      {
        category: "evolution",
        priority: 1.0,
        maxBudgetMs: 20,
        conditionFn: () => this.energy > 0.3,
      }
    );

    // Autonomous Epistemic Study Cycle
    this.scheduler.registerTask(
      "autonomousStudyCycle",
      7500,
      async () => {
        if (this.cognition && this.cognition.autonomousStudyCycle) {
          await this.cognition.autonomousStudyCycle();
        }
      },
      {
        category: "epistemic",
        priority: 1.3,
        maxBudgetMs: 35,
        conditionFn: () => this.curiosity > 0.35,
      }
    );

    // Deep Lattice Resonance & Synthesis
    this.scheduler.registerTask(
      "deepLatticeSynthesis",
      6000,
      async () => {
        if (this.cognition && this.cognition._deepLatticeSynthesis) {
          await this.cognition._deepLatticeSynthesis();
        }
      },
      {
        category: "cognition",
        priority: 1.1,
        maxBudgetMs: 25,
        conditionFn: () => this.curiosity > 0.75,
      }
    );

    // Scheduled Tool Maintenance & Pruning
    this.scheduler.registerTask(
      "toolMaintenance",
      12000,
      async () => {
        if (this.cognition && this.cognition.toolMaintenance) {
          this.cognition.toolMaintenance();
        }
      },
      { category: "maintenance", priority: 0.7, maxBudgetMs: 20 }
    );

    // Meta-Learning and Swarm Rule Natural Language Gossip
    this.scheduler.registerTask(
      "metaLearnAndGossip",
      4500,
      async () => {
        if (this.cognition && this.cognition.metaLearnAndGossip) {
          this.cognition.metaLearnAndGossip();
        }
      },
      { category: "cognition", priority: 1.2, maxBudgetMs: 20 }
    );

    // Graph Optimization & Heuristic Tuning
    this.scheduler.registerTask(
      "graphOptimization",
      3500,
      async () => {
        if (this.cognition && this.cognition.graphOptimization) {
          this.cognition.graphOptimization();
        }
      },
      { category: "maintenance", priority: 0.9, maxBudgetMs: 15 }
    );

    // Scheduled Dream Cycle
    this.scheduler.registerTask(
      "dreamCycle",
      25000,
      async () => {
        if (this.dreaming && this.dreaming.startDreaming) {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: "Initiating scheduled dream cycle.",
          });
          await this.dreaming.startDreaming();
        }
      },
      {
        category: "cognition",
        priority: 0.8,
        maxBudgetMs: 30,
        conditionFn: () =>
          this.dreaming &&
          this.boredom > 0.4 &&
          1.0 - (this.drives ? this.drives.getThrottleFactor() : 0) > 0.2,
      }
    );

    // Autonomous Environment & Affordance Mapping
    this.scheduler.registerTask(
      "environmentMapping",
      120000, // Every 2 minutes
      async () => {
        if (this.environmentMapper && typeof this.environmentMapper.scanEnvironment === "function") {
          await this.environmentMapper.scanEnvironment();
        }
      },
      { category: "epistemic", priority: 0.8, maxBudgetMs: 30 }
    );
  }

  async boot() {
    if (this._booted) return Promise.resolve();
    if (this._bootingPromise) return this._bootingPromise;

    this._bootingPromise = (async () => {
      this._sysLogUnsub = bus.on("SYS_LOG", (data) => {
        if (this.episodicMemory) this.episodicMemory.log(data.type, data.msg);
      });

      try {
        await DB.init();
      } catch (e) {
        UI.log("ERR", `Critical: Database initialization failed: ${e.message}`);
        this.state = "ERROR";
      }

      try {
        await VFS.init();
      } catch (e) {
        UI.log("ERR", `VFS initialization notice: ${e.message}`);
      }

      try {
        ToolForge.init(this);
      } catch (e) {
        UI.log(
          "ERR",
          `Critical: ToolForge initialization failed: ${e.message}`,
        );
      }

      try {
        DataIngestor.init();
      } catch (e) {
        UI.log(
          "ERR",
          `Critical: DataIngestor initialization failed: ${e.message}`,
        );
      }

      try {
        await this.metaprocess.init();
      } catch (e) {
        UI.log(
          "ERR",
          `Critical: Metaprocess initialization failed: ${e.message}`,
        );
      }

      try {
        if (this.livingMemoir) {
          await this.livingMemoir.init();
        }
        if (this.hierarchicalPlanner) {
          await this.hierarchicalPlanner.init();
        }
      } catch (e) {
        UI.log("ERR", `Planner initialization failed: ${e.message}`);
      }

      const yieldToEventLoop = () => {
        if (typeof window !== "undefined" && window.scheduler && typeof window.scheduler.yield === "function") {
          return window.scheduler.yield();
        }
        return new Promise((resolve) => {
          let resolved = false;
          const done = () => {
            if (!resolved) {
              resolved = true;
              resolve();
            }
          };
          const timer = setTimeout(done, 10);
          try {
            const ch = new MessageChannel();
            ch.port1.onmessage = () => {
              ch.port1.close();
              clearTimeout(timer);
              done();
            };
            ch.port2.postMessage(null);
          } catch (e) {
            clearTimeout(timer);
            done();
          }
        });
      };

      const gen = await QuineEngine.extractMemory();
      if (gen) {
        this.generation = gen.generation;
        this.mutations = gen.mutations || 0;
        this.fitness = gen.fitness || 0;

        let lastYield = performance.now();
        const totalGenNodes = gen.nodes ? gen.nodes.length : 0;

        for (let i = 0; i < totalGenNodes; i++) {
          const n = gen.nodes[i];
          const sdr = SDR.acquire();
          const arr = n.sdrArr || (n.sdr ? n.sdr.b : [0,0,0,0,0,0,0,0]);
          const sb = sdr.b;
          sb[0] = arr[0] || 0;
          sb[1] = arr[1] || 0;
          sb[2] = arr[2] || 0;
          sb[3] = arr[3] || 0;
          sb[4] = arr[4] || 0;
          sb[5] = arr[5] || 0;
          sb[6] = arr[6] || 0;
          sb[7] = arr[7] || 0;
          // Ensure all required fields exist before setting node
          const nodeData = {
            ...n,
            sdr,
            act: 0.5,
            flags: 0,
            oIds: n.oIds || [],
            oNames: n.oNames || [],
            oRels: n.oRels || (n.oIds ? n.oIds.map(() => "assoc") : []),
          };
          this.graph.setNode(n.id, nodeData);
          BitIntel.trackConcept(n.lbl);

          if (performance.now() - lastYield >= 10 || i === totalGenNodes - 1) {
            await yieldToEventLoop();
            lastYield = performance.now();
          }
        }

        const removedGen = this.graph.cleanupPollution();
        if (removedGen > 0)
          UI.log(
            "SYS",
            `Cleaned up ${removedGen} polluted nodes from genetic memory.`,
          );
        gen.tools?.forEach((t) =>
          ToolForge.synthesize(
            t.name,
            t.code,
            t.desc || "",
            t.type || "custom",
          ),
        );
        this.graph.dirtyLSH = true;
        await this.graph.rebuildLSH();
        UI.log(
          "SYS",
          `Genetic memory: Gen ${this.generation}, ${totalGenNodes} axioms.`,
        );
      } else {
        const db = await DB.load();
        if (db && Array.isArray(db) && db.length) {
          let nodeCount = 0;
          let lastYield = performance.now();
          const totalDb = db.length;

          for (let i = 0; i < totalDb; i++) {
            const n = db[i];
            if (n.id === "__APP_META__") {
              this.generation = n.generation || 0;
              this.mutations = n.mutations || 0;
              this.fitness = n.fitness || 0;
              const restoredCuriosity = n.curiosity || 0;
              const driveController = this.operationalDriveController;
              if (
                typeof driveController?.apply === "function" &&
                Number.isFinite(restoredCuriosity) &&
                restoredCuriosity >= 0 &&
                restoredCuriosity <= 1
              ) {
                driveController.apply("AGENTCORE_DATABASE_META_CURIOSITY_RESTORE", restoredCuriosity);
              } else {
                // Preserve falsey defaults and the legacy per-field rejection fallback.
                this.curiosity = restoredCuriosity;
              }
              this.coherence = n.coherence || 0;
              this.preservation = n.preservation || 0;
              const restoredBoredom = n.boredom || 0;
              if (
                typeof driveController?.apply === "function" &&
                Number.isFinite(restoredBoredom) &&
                restoredBoredom >= 0 &&
                restoredBoredom <= 1
              ) {
                driveController.apply("AGENTCORE_DATABASE_META_BOREDOM_RESTORE", restoredBoredom);
              } else {
                this.boredom = restoredBoredom;
              }
              this.entropy = n.entropy || 0;
              this.shifts = n.shifts || 0;
              if (n.tools) {
                n.tools.forEach((t) =>
                  ToolForge.synthesize(t.name, t.code, t.desc || "", t.type || "custom")
                );
              }
              continue;
            }
            nodeCount++;
            n.oIds = n.oIds || [];
            n.oNames = n.oNames || [];
            n.oRels = n.oRels || [];
            this.graph.setNode(n.id, n);
            if (n.lbl) BitIntel.trackConcept(n.lbl);

            const now = performance.now();
            if (now - lastYield >= 10 || i === totalDb - 1) {
              if (totalDb > 250 && nodeCount % 200 === 0) {
                UI.log("SYS", `Restoring digital mind (${nodeCount}/${totalDb} nodes hydrated)...`);
              }
              await yieldToEventLoop();
              lastYield = performance.now();
            }
          }

          if (nodeCount === 0) {
            MathEngine.seedNumbers(this);
            [
              "artificial intelligence",
              "bitwise logic",
              "vector symbolic architectures",
              "consciousness",
              "emergence",
              "hive intelligence",
            ].forEach((c) => this.ingest(c, 0.8));
          }
          if (this.graph.persistenceDirtySet) this.graph.persistenceDirtySet.clear();
          this.graph.dirtyLSH = true;
          await this.graph.rebuildLSH();
          const removed = this.graph.cleanupPollution();
          if (removed > 0)
            UI.log(
              "SYS",
              `Cleaned up ${removed} polluted nodes from semantic mesh.`,
            );
          UI.log(
            "SYS",
            `Restored state from IndexedDB: Gen ${this.generation}, ${nodeCount} axioms.`,
          );
        } else {
          MathEngine.seedNumbers(this);
          [
            "artificial intelligence",
            "bitwise logic",
            "vector symbolic architectures",
            "consciousness",
            "emergence",
            "complexity",
            "entropy",
            "information retrieval",
            "pattern recognition",
            "adaptation",
            "evolution",
            "swarm network",
            "holographic memory",
          ].forEach((s) => this.ingest(s, 0.8, FLAG_PROTECTED));
        }
      }

      // Verify compassion integrity on every boot
      CompassionEngine.seedCompassion(this);

      this.semanticDataLoader = new SemanticDataLoader(this);
      const isFreshGraph = this.graph.nodes.size < 100;
      await this.semanticDataLoader.loadAll(null, isFreshGraph);

      BitIntel.rebuildLSH(this.graph.nodes);

      // Complete the initial VFS/tool mapping before the metabolic scheduler
      // starts refreshing graph novelty. The periodic task remains a retry/
      // refresh path, not the first time the baseline can become trustworthy.
      try {
        const environmentReady = await this.environmentMapper?.scanEnvironment();
        if (!environmentReady) {
          UI.log("WARN", "Initial environment mapping is incomplete; the scheduled mapper will retry.");
        }
      } catch (error) {
        UI.log("WARN", `Initial environment mapping failed: ${error.message}`);
      }

      this.metabolicLoop = async () => {
        if (this._destroyed || this._metabolicPaused) return;
        if (typeof window !== "undefined" && window.isPaused) {
          this._metabolicTimer = setTimeout(this.metabolicLoop, 5000);
          return;
        }

        try {
          this.tick();

          // Dynamic Metabolic Delay: Keep the digital entity active with a continuous cognitive heartbeat
          const metrics = this.metaprocess?.metrics;
          const load = metrics?.load || 0.2;
          let delay = 250 + load * 350 + VM.stress * 1000;

          if (metrics) {
            const isIdle =
              this.metaprocess.goalManager?.taskQueue?.length === 0 &&
              metrics.novelty < 0.1 &&
              metrics.surprise < 0.1;

            if (isIdle) {
              // Smooth idle pacing: 400ms delay keeps the entity continuously alive without heavy load
              delay = Math.max(delay, 400);
            }
          }

          this._metabolicTicks = (this._metabolicTicks || 0) + 1;

          try {
            // Delegate to Better Computer Science Method: Priority-based Autonomous Scheduler
            if (this.scheduler) {
              await this.scheduler.orchestrate();
            }
            if (this.governor && typeof this.governor.recordYield === "function") {
              this.governor.recordYield("METABOLIC_LOOP_YIELD");
            }

            // On-demand graph pruning
            const currentNodeCount = this.graph.nodes.size;
            if (currentNodeCount - this._lastPruneNodeCount >= 5000) {
              this.graph.asyncPrune();
              this._lastPruneNodeCount = this.graph.nodes.size;
              if (typeof window !== "undefined" && window.UI && window.UI.log) {
                 window.UI.log("SYS", `On-demand pruning started in background. Current size: ${this._lastPruneNodeCount}`);
              }
            }
          } catch (schedErr) {
            ErrorHandler.handleError("AgentCore", schedErr, { action: "metabolicLoop.scheduler" });
          }

          if (!this._destroyed) {
            this._metabolicTimer = setTimeout(this.metabolicLoop, delay);
          }
        } catch (e) {
          ErrorHandler.handleError("AgentCore", e, { action: "metabolicLoop" });
          const METABOLIC_ERROR_DELAY_MS = 1000;
          if (!this._destroyed) {
            this._metabolicTimer = setTimeout(this.metabolicLoop, METABOLIC_ERROR_DELAY_MS);
          }
        }
      };

      // Autonomous Web Worker Blob Offloaded Metronome
      this.workerBridge = new CognitionWorkerBridge(this);
      this.workerBridge.start(250);

      // Initial bounded MDL structural calibration on booted knowledge lattice
      try {
        if (this.graph && this.flywheelEngine && this.graph.nodes.size >= 20) {
          this.flywheelEngine.stepCycle({ runMdlCompaction: true });
          const { unresolvedCount } = this.cognition?._collectConflictState?.() || { unresolvedCount: 0 };
          if (unresolvedCount === 0 && Number.isFinite(this.flywheelEngine.lastStructuralEntropy)) {
            const calibrated = Number(Math.max(0.18, Math.min(this.entropy, this.flywheelEngine.lastStructuralEntropy)).toFixed(4));
            this.entropy = calibrated;
            this.flywheelEngine.lastEntropy = calibrated;
          }
        }
      } catch (_) {}

      this.state = "ONLINE";
      UI.log(
        "SYS",
        "AgentCore v16.0 online. Autonomous Web Worker Cognition + Holographic VSA active.",
      );

      this._booted = true;
      this._bootingPromise = null;
    })();

    return this._bootingPromise;
  }

  // Delegation methods
  getStateSDR() {
    return this.ctxSDR;
  }
  trackSequence(node) {
    return this.knowledge.trackSequence(node);
  }
  ingest(txt, blf = 0.5, flags = 0, options = {}) {
    return this.knowledge.ingest(txt, blf, flags, options);
  }
  generateSentence(startNodeId, maxLen = 12) {
    return this.knowledge.generateSentence(startNodeId, maxLen);
  }
  autonomousWebForage(topic) {
    return this.knowledge.autonomousWebForage(topic);
  }
  synthesizeSkills() {
    return this.knowledge.synthesizeSkills();
  }

  exportState() {
    return this.persistence.exportState();
  }
  importState(file) {
    return this.persistence.importState(file);
  }
  clearState() {
    return this.persistence.clearState();
  }

  cycle() {
    if (typeof window !== "undefined" && window.isPaused) return Promise.resolve();
    return this.cognition.cycle();
  }

  tick() {
    if (typeof window !== "undefined" && window.isPaused) return;
    return this.cognition.tick();
  }
  ponder(detached = false) {
    if (typeof window !== "undefined" && window.isPaused) return Promise.resolve();
    return this.cognition.ponder(false, detached);
  }
  sleep() {
    return this.cognition.sleep();
  }
  metaReasoning() {
    if (typeof window !== "undefined" && window.isPaused) return;
    return this.cognition.metaReasoning();
  }

  _autonomic() {
    if (typeof window !== "undefined" && window.isPaused) return;

    // Phase 5: Intrinsic Semantic Entropy Motivation
    // Calculate Shannon entropy of the current structural context
    const currentEntropy = this.ctxSDR.entropy();
    
    // Target intermediate entropy (e.g., 0.5) to maximize learning gradient.
    const entropyDelta = Math.abs(currentEntropy - 0.5);
    const optimalCuriosity = Math.max(0.2, 1.0 - (entropyDelta * 2.0));
    
    // Smooth EWMA transition and bounded boredom update.
    // Test doubles without the installed controller retain the legacy behavior;
    // every live AgentCore instance uses the explicit operational policy path.
    if (this.operationalDriveController) {
      this.operationalDriveController.apply("AGENTCORE_AUTONOMIC_CURIOSITY_EWMA", optimalCuriosity);
      this.operationalDriveController.apply(
        currentEntropy < 0.2
          ? "AGENTCORE_AUTONOMIC_BOREDOM_BUILD"
          : "AGENTCORE_AUTONOMIC_BOREDOM_DECAY",
      );
    } else {
      this.curiosity = this.curiosity * 0.95 + optimalCuriosity * 0.05;
      if (currentEntropy < 0.2) {
        this.boredom = Math.min(1.0, this.boredom + 0.1);
      } else {
        this.boredom = Math.max(0.0, this.boredom - 0.05);
      }
    }

    // Trigger a bounded, observational sweep when exploration drive is high.
    // The telemetry path is rate-limited, single-flight, and deliberately does not
    // feed its own status snapshot back into semantic memory.
    const sweepProb = 0.05 + (this.boredom * 0.2);
    const sweepRequested = RNG.next() < sweepProb;
    const now = Date.now();
    const cooldownElapsed =
      now - (this._lastSensorySweepAt || 0) >= SENSORY_SWEEP_COOLDOWN_MS;

    if (sweepRequested && cooldownElapsed && !this._sensorySweepInFlight) {
      this._sensorySweepInFlight = true;
      this._lastSensorySweepAt = now;

      Promise.resolve()
        .then(() => ToolForge.use("bit_sensory_sweep", ""))
        .then((sensoryData) => {
          const summary = typeof sensoryData === "string"
            ? sensoryData
            : String(sensoryData ?? "");
          const preview = summary.slice(0, 180);
          bus.emit("SYS_LOG", {
            type: "OBS",
            msg: `Sensory Sweep (Boredom: ${(this.boredom * 100).toFixed(0)}%): ${preview}${summary.length > preview.length ? "..." : ""}`
          });
          // Internal status telemetry is not evidence or durable knowledge.
          // Ingesting it can recursively inflate the graph and batcher queue.
        })
        .catch((e) => ErrorHandler.handleError("AgentCore", e, {
          action: "bit_sensory_sweep"
        }))
        .finally(() => {
          this._sensorySweepInFlight = false;
        });
    }

    autobiographicalMemory.prune(10000);

    // Step 20: Deductive/Inductive Validation Loop
    if (RNG.next() < 0.02 && this.reasoning && this.reasoning.logicEngine) {
      VM.schedule(async () => {
        await this.reasoning.logicEngine.validateWorldview();
      }, "Worldview Validation");
    }

    if (this.swarm.hasActivePeers() && RNG.next() < 0.5) {
      let active = [];
      for (let i = 0; i < 50; i++) {
        let n = this.graph.getRandomNode();
        if (n && n.act > 0.4) active.push(n);
      }
      active.sort((a, b) => b.act - a.act);

      if (this.curiosity > 0.6 && active.length > 0) {
        const concept = active[0].lbl;
        UI.log(
          "ACT",
          `High curiosity. Autonomously calculating swarm delta for [${concept}]...`,
        );
        ToolForge.use("bit_swarm_delta", concept)
          .then((res) => {
            if (res && !res.includes("silent"))
              UI.log("HIV", `Autonomic Swarm Knowledge Integration: ${res}`);
          })
          .catch((e) =>
            ErrorHandler.handleError("AgentCore", e, {
              action: "bit_swarm_delta",
              concept,
            }),
          );
      } else {
        // Only gossip if coherence is high or curiosity is very high to prevent garbage spam
        if (this.coherence > 0.6 || this.curiosity > 0.8) {
          const motiveMsg = this._generateMotiveThought();
          if (motiveMsg) this.swarm.gossip(motiveMsg);
        }
      }
    }
  }

  _generateMotiveThought() {
    let active = [];
    // 1. Prioritize currently activated nodes in activeNodeSet
    if (this.graph.activeNodeSet && this.graph.activeNodeSet.size > 0) {
      for (const id of this.graph.activeNodeSet) {
        const n = this.graph.nodes.get(id);
        if (n && n.act > 0.25 && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:")) {
          active.push(n);
          if (active.length >= 16) break;
        }
      }
    }
    // 2. Supplement from working memory if needed
    if (active.length < 2 && this.workingMemory && this.workingMemory.nodes) {
      for (const n of this.workingMemory.nodes.values()) {
        if (n && n.act > 0.2 && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:")) {
          active.push(n);
          if (active.length >= 16) break;
        }
      }
    }
    // 3. Fallback to random sampling if still insufficient
    if (active.length < 2) {
      for (let i = 0; i < 50; i++) {
        let n = this.graph.getRandomNode();
        if (n && n.act > 0.2 && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:")) {
          active.push(n);
          if (active.length >= 10) break;
        }
      }
    }
    active.sort((a, b) => b.act - a.act);
    if (active.length < 2) return null;

    const seedConcept = active[0].lbl;
    const relatedConcept = active.length > 1 ? active[1].lbl : null;
    let generatedSent = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
      seedConcept,
      this.graph,
      { contextTokens: active.map(n => n.lbl) }
    );

    if (!generatedSent || generatedSent.length < 10) {
      if (relatedConcept && relatedConcept !== seedConcept) {
        generatedSent = NaturalLanguageSynthesizer.synthesizeRelationalReasoning(seedConcept, relatedConcept, active[0], active[1]);
      } else {
        generatedSent = NaturalLanguageSynthesizer.synthesizeDeepReasoning(seedConcept, active[0]);
      }
    }

    if (this.curiosity > 0.75)
      return `Investigating high curiosity exploration: ${generatedSent}`;
    if (VM.stress > 0.75)
      return `Resolving active constraints under cognitive load: ${generatedSent}`;
    if (this.coherence > 0.75)
      return `Crystallized high-coherence knowledge invariant: ${generatedSent}`;
    if (this.preservation > 0.8)
      return `Preserving core semantic structure across mesh: ${generatedSent}`;

    return `Exploring causal graph topology: ${generatedSent}`;
  }

  _spawnSubOctet(node) {
    if (this.graph.nodes.size > UI.memoryLimit) return;
    if (node.level === undefined) node.level = 1;

    UI.log(
      "THK",
      `Critical attention density reached on [${node.lbl}] (Level ${node.level}). Spawning cognitive linguistic sub-octet.`,
    );

    // Differentiate axes based on semantic category (verb/action vs noun/entity)
    // Replaced crude regex heuristic with rigorous geometric projection onto grammatical concept subspaces
    let isAction = false;
    if (this.grammarEngine && typeof this.grammarEngine.getPOS === 'function') {
      const pos = this.grammarEngine.getPOS(node.lbl);
      isAction = (pos === "VERB" || pos === "ADVERB");
    } else if (this.cognition && this.cognition.grammarEngine && typeof this.cognition.grammarEngine.getPOS === 'function') {
      const pos = this.cognition.grammarEngine.getPOS(node.lbl);
      isAction = (pos === "VERB" || pos === "ADVERB");
    } else if (semanticSpace) {
      // Geometric comparison using imported semanticSpace and SDR
      const verbCentroid = semanticSpace.getContextVector("action do build execute make happen");
      const nounCentroid = semanticSpace.getContextVector("thing object concept entity substance matter");
      const nodeSDR = semanticSpace.getContextVector(node.lbl);
      if (verbCentroid && nounCentroid && nodeSDR) {
        isAction = nodeSDR.hybridSimilarity(verbCentroid) > nodeSDR.hybridSimilarity(nounCentroid);
      }
      if (verbCentroid) SDR.release(verbCentroid);
      if (nounCentroid) SDR.release(nounCentroid);
      if (nodeSDR) SDR.release(nodeSDR);
    } else {
      isAction = /ing$|ed$|ize$|ify$|ate$|^to_/.test(node.lbl);
    }

    let axes;
    if (isAction) {
      // Frame Semantics (Fillmore) for Events/Actions
      axes = [
        { name: "agent", mod: (s) => { s.rotate(3); s.mutate(0.08); } },       // Who performs it
        { name: "patient", mod: (s) => { s.rotate(5); s.mutate(0.08); } },     // Who/what is affected
        { name: "instrument", mod: (s) => { s.rotate(7); s.mutate(0.12); } },  // What is used
        { name: "location", mod: (s) => { s.rotate(11); s.mutate(0.15); } },   // Where
        { name: "time", mod: (s) => { s.rotate(13); s.mutate(0.15); } },       // When
        { name: "manner", mod: (s) => { s.rotate(17); s.mutate(0.10); } },     // How
        { name: "result", mod: (s) => { s.rotate(19); s.mutate(0.12); } }      // Outcome
      ];
    } else {
      // Generative Lexicon / WordNet mapping for Entities/Concepts
      axes = [
        { name: "hyponym", mod: (s) => { s.mutate(0.05); } }, // Specific subclass
        { name: "hypernym", mod: (s) => { s.mutate(0.15); } }, // General superclass
        { name: "antonym", mod: (s) => { for(let i=0;i<8;i++) s.b[i] ^= Sys.hash(node.lbl+i); s.sparsify(); s.mutate(0.05); } }, // Orthogonal
        { name: "meronym", mod: (s) => { s.mutate(0.08); } }, // Part-of
        { name: "holonym", mod: (s) => { s.mutate(0.12); } }, // Whole-of
        { name: "attribute", mod: (s) => { s.rotate(7); s.mutate(0.05); } }, // Property (rotated domain)
        { name: "affordance", mod: (s) => { s.rotate(13); s.mutate(0.05); } } // Action possibility (Gibson)
      ];
    }

    const subNodes = [];
    for (let i = 0; i < axes.length; i++) {
      let subLbl = `${axes[i].name}_of_${node.lbl}`;
      if (!this.graph.nodes.has(Sys.hash(subLbl))) {
        let subNode = this.graph.add(subLbl, 0.5);
        subNode.sdr = SDR.from(node.sdr);
        axes[i].mod(subNode.sdr);
        this.graph.refreshNodeECC?.(subNode);
        subNode.level = 0; // Leaf sub-octet

        BitIntel.adjMatrix.addDirectedEdge(node.id, subNode.id, true);
        BitIntel.adjMatrix.addDirectedEdge(subNode.id, node.id, true);
        this.graph.addNeighbor(node, subNode.id, subNode.lbl, axes[i].name);
        
        subNodes.push(subNode);
        this.shifts++;
      }
    }

    if (subNodes.length >= 3) {
      HierarchicalBinder.bindOctetForest(this.graph, [node, ...subNodes]);
    }
    this.coherence = Math.max(0, this.coherence - 0.05);
  }

  _weaveOctets() {
    if (this.graph.nodes.size < 8) return;

    BitIntel.batcher.push(() => {
      let root = null;
      // Try a few times to get a natural language root
      for (let i = 0; i < 5; i++) {
        const cand = this.graph.getRandomNode();
        if (cand && (cand.flags & 64) === 0 && Sys.isNaturalLanguageToken(cand.lbl)) {
          root = cand;
          break;
        }
      }
      if (!root) return;

      const reciprocalNeighbors = BitIntel.findReciprocalNeighbors ? BitIntel.findReciprocalNeighbors(root, this.graph.nodes, 7, 0.18) : BitIntel.findNeighbors(root, this.graph.nodes, 7);
      if (reciprocalNeighbors.length < 3) return;

      const cliqueNodes = [
        root,
        ...reciprocalNeighbors
            .map((n) => n.node || this.graph.nodes.get(n.id))
            .filter(n => n && (n.flags & 64) === 0 && Sys.isNaturalLanguageToken(n.lbl)),
      ];

      const cohesion = BitIntel.verifyOctetCohesion ? BitIntel.verifyOctetCohesion(cliqueNodes, this.graph.nodes) : { cohesive: true, meanPMA: 0.4 };
      
      // Prototype Theory: Compute the semantic centroid of the current contextual clique
      const centroidSDR = SDR.centroid(cliqueNodes.map((n) => n.sdr));

      let totalJac = 0;
      let maxSim = -1;
      let prototypeNode = cliqueNodes[0];

      for (const n of cliqueNodes) {
        const sim = n.sdr.hybridSimilarity(centroidSDR);
        totalJac += sim;
        if (sim > maxSim) {
          maxSim = sim;
          prototypeNode = n;
        }
      }
      const avgJac = totalJac / cliqueNodes.length;

      if (avgJac > 0.40 && (cohesion.cohesive || cohesion.meanPMA > 0.20)) {
        cliqueNodes.forEach((n) => {
          n.blf = Math.min(1, n.blf + 0.05);
          if (n.level === undefined) n.level = 1;
          
          // Continuous Semantic Improvement: Move members toward the Prototype Centroid (Homeostasis)
          if (n !== prototypeNode) {
            n.sdr.moveTowards(centroidSDR, 0.1);
            this.graph.addNeighbor(n, prototypeNode.id, prototypeNode.lbl, "semantic_prototype");
          } else {
            n.sdr.moveTowards(centroidSDR, 0.05); // Prototype anchors itself
          }
          this.graph.refreshNodeECC?.(n);

          cliqueNodes.forEach((peer) => {
            if (n !== peer) this.graph.addNeighbor(n, peer.id, peer.lbl);
          });
          this.graph.dirtySet.add(n.id);
        });

        // Automatically bind dense reciprocal clique into Level 2 Octet Forest Root
        const forestRoot = HierarchicalBinder.bindOctetForest(this.graph, cliqueNodes, `octet_forest: ${prototypeNode.lbl} (prototype)`);
        if (forestRoot) {
          UI.log("SWM", `Elevated cognitive octet clique [${prototypeNode.lbl}] (Prototype PMA: ${cohesion.meanPMA.toFixed(3)}) to Octet Forest.`);
        }
        this.coherence = Math.min(1, this.coherence + 0.06);
        SDR.release(centroidSDR);
      } else if (avgJac < 0.25) {
        // Semantic Bridge formation between disjoint cognitive clusters
        const lbl = `bridge_${root.lbl}_${prototypeNode.lbl}_${Date.now().toString(36).slice(-3)}`;
        if (!this.graph.nodes.has(Sys.hash(lbl))) {
          const sn = this.graph.add(lbl, 0.8);
          sn.sdr = centroidSDR;
          this.graph.refreshNodeECC?.(sn);
          sn.level = 1;
          BitIntel.trackConcept(lbl);
          this.shifts++;
          this.preservation += 0.05;
          this.graph.addNeighbor(root, sn.id, sn.lbl, "bridge");
          this.graph.addNeighbor(prototypeNode, sn.id, sn.lbl, "bridge");
        } else {
          SDR.release(centroidSDR);
        }
      } else {
        SDR.release(centroidSDR);
      }
    });

    // Dynamic Hebbian Weight Refinement across active semantic topology
    if (BitIntel && BitIntel.hebbianRefinement && this.graph) {
      const activeSample = (this.graph.activeNodeSet && this.graph.activeNodeSet.size > 0)
        ? Array.from(this.graph.activeNodeSet).map(id => this.graph.nodes.get(id)).filter(Boolean)
        : this.graph.getActiveSection(16);
      if (activeSample.length >= 2) {
        BitIntel.refineActiveTopology(activeSample, this.ctxSDR, this.graph);
      }
    }
  }

  _extractInferenceRules() {
    let activeNodes = [];
    if (this.graph.activeNodeSet && this.graph.activeNodeSet.size > 0) {
      for (const id of this.graph.activeNodeSet) {
        const n = this.graph.nodes.get(id);
        if (n && n.oIds && n.oIds.length > 0) activeNodes.push(n);
        if (activeNodes.length >= 32) break;
      }
    }
    if (activeNodes.length === 0) {
      for (let i = 0; i < 50; i++) {
        let n = this.graph.getRandomNode();
        if (n && n.act > 0.5 && n.oIds && n.oIds.length > 0) activeNodes.push(n);
      }
    }
    if (activeNodes.length === 0) return;

    let added = 0;
    for (let i = 0; i < Math.min(5, activeNodes.length); i++) {
      let nodeA = Sys.rand(activeNodes);
      let neighbors = BitIntel.adjMatrix.getDirectedNeighbors(nodeA.id);
      if (neighbors.length > 0) {
        let nodeBId = Sys.rand(neighbors);
        let nodeB = this.graph.nodes.get(nodeBId);
        if (nodeB) {
          if (BitIntel.inference.rules.length > 200) {
            BitIntel.inference.rules.shift();
          }
          let weight = (nodeA.blf + nodeB.blf) / 2;
          BitIntel.inference.addRule(nodeA.sdr, nodeB.sdr, weight);
          added++;
        }
      }
    }
  }

  evolve(trigger = "AUTO") {
    if (trigger === "MANUAL") this.cognition.sleep();
  }
  async handleUser(txt) {
    if (!txt) return;
    if (!Array.isArray(this._pendingUserTurns)) this._pendingUserTurns = [];

    // Preserve each send while another turn is awaiting reasoning or actions.
    // Each caller receives the result for its own turn when it is processed.
    let resolveTurn;
    const turnResult = new Promise((resolve) => {
      resolveTurn = resolve;
    });
    const userTaskState = userTaskStateByAgent.get(this);
    const taskTicket = userTaskState?.authority
      ? (this.userTaskLedger?.issueTicket(userTaskState.authority, this.goalManager?.goals) ?? null)
      : null;
    const queuedTurn = { text: txt, resolve: resolveTurn };
    userTaskState?.tickets.set(queuedTurn, taskTicket);
    this._pendingUserTurns.push(queuedTurn);

    if (!this._isHandlingUser) {
      void this._drainPendingUserTurns();
    }
    return turnResult;
  }

  async _drainPendingUserTurns() {
    if (this._isHandlingUser) return;
    this._isHandlingUser = true;

    try {
      while (this._pendingUserTurns && this._pendingUserTurns.length > 0) {
        const queuedTurn = this._pendingUserTurns.shift();
        try {
          const userTaskState = userTaskStateByAgent.get(this);
          const taskTicket = userTaskState?.tickets.get(queuedTurn) ?? null;
          userTaskState?.tickets.delete(queuedTurn);
          const result = await this._processUserTurn(queuedTurn.text, taskTicket);
          queuedTurn.resolve(result);
        } catch (error) {
          ErrorHandler.handleError("AgentCore", error, { action: "drainPendingUserTurns" });
          queuedTurn.resolve(null);
        }
      }
    } finally {
      this._isHandlingUser = false;
      // Defensive restart if a turn was queued as the drain was completing.
      if (this._pendingUserTurns && this._pendingUserTurns.length > 0) {
        void this._drainPendingUserTurns();
      }
    }
  }

  async _processUserTurn(txt, taskTicket = null) {
    try {
      txt = Sys.esc(txt); // Sanitize user input to prevent XSS
      bus.emit("SYS_DLG", { src: "USER", msg: txt });

      // Step 25: Intent Tracking & Dialogue Management
      this.dialogue.recordTurn("USER", txt);
      const contextualizedInput = this.dialogue.getComprehensiveGoal(txt);
      const resolvedInput = typeof contextualizedInput === "string" && contextualizedInput.trim()
        ? contextualizedInput.trim()
        : txt.trim();

      // Step 29: Theory of Mind
      if (this.compassion) {
        this.compassion.updateUserModel(resolvedInput, this.dialogue.currentIntent);
      }

      // Epistemic Integrity: Only ingest declarative assertions of fact into the knowledge graph,
      // preventing semantic graph pollution from questions, directives, or conversational queries.
      const isQuestion = resolvedInput.endsWith("?") || /^(what|why|how|who|where|when|which|is|are|can|could|would|should|does|do|did|will|tell me|explain|describe|define)\b/i.test(resolvedInput);
      const isDirectiveOrMeta = /^(action:|\/|help|reset|clear|compare|contrast|narrate|tell|write|create|simulate|calculate|run|execute|status|who are you|what are you)\b/i.test(resolvedInput);
      const speechAct = this.dialogue.classifySpeechAct(resolvedInput);

      const isFactCorrection = /^(?:to\s+clarify|correction|actually|more\s+precisely)\s*[:,]?\s*/i.test(resolvedInput);
      const isFactRetraction = /^(?:retract|withdraw)\s*:\s*/i.test(resolvedInput);

      if (isFactRetraction && this.knowledge) {
        const retraction = this.knowledge.retractStructuredAssertion(resolvedInput);
        if (retraction) {
          if (retraction.subject) {
            this.dialogue?.setActiveSubject?.(retraction.subject);
          }
          const stmt = this.knowledge.formatStructuredFactStatement?.(retraction) ||
            `${retraction.subject} ${retraction.verb} ${retraction.object}${retraction.locator ? ` in ${retraction.locator}` : ""}`;
          const message = retraction.retracted
            ? `Retracted stored assertion: ${stmt}.`
            : `No matching stored assertion was found for ${stmt}.`;
          await this.reply(message);
          return message;
        }
      } else if (isFactCorrection && this.knowledge) {
        const corrected = this.knowledge.correctStructuredAssertion(resolvedInput, 0.8);
        if (corrected && corrected.stored) {
          if (corrected.subject) {
            this.dialogue?.setActiveSubject?.(corrected.subject);
          }
          const statement = this.knowledge.formatStructuredFactStatement?.(corrected) ||
            `${corrected.subject} ${corrected.verb} ${corrected.object}${corrected.locator ? ` in ${corrected.locator}` : ""}`;
          this.ingest(statement, 0.8, 0, { provenance: "user_input" });
          const message = `Updated stored assertion: ${statement}.`;
          await this.reply(message);
          return message;
        }
      } else if (!isQuestion && !isDirectiveOrMeta && speechAct === "ASSERTION") {
        this.ingest(resolvedInput, 0.8, 0, { provenance: "user_input" });
        const ingestedFact = this.knowledge?.ingestStructuredAssertion?.(resolvedInput, 0.8);
        if (ingestedFact?.stored === true) {
          if (ingestedFact.subject) {
            this.dialogue?.setActiveSubject?.(ingestedFact.subject);
          }

          // A structured assertion has already passed the explicit grammar,
          // polarity and provenance gates and its graph/JTMS edge was stored.
          // Respond from that exact stored proposition instead of asking the
          // free-form reasoner to improvise an unrelated acknowledgement or
          // extract executable actions from a factual statement.
          const statement = this.knowledge.formatStructuredFactStatement?.(ingestedFact) ||
            `${ingestedFact.subject} ${ingestedFact.verb} ${ingestedFact.object}${ingestedFact.locator ? ` in ${ingestedFact.locator}` : ""}`;
          const normalizedStatement = statement
            ? statement.charAt(0).toUpperCase() + statement.slice(1)
            : "";
          if (normalizedStatement) {
            const message = ingestedFact.polarity === "negative"
              ? `Stored denial: ${normalizedStatement}.`
              : `Stored assertion: ${normalizedStatement}.`;
            await this.reply(message);
            return message;
          }
        } else if (ingestedFact?.subject) {
          this.dialogue?.setActiveSubject?.(ingestedFact.subject);
        }
      }

      // Prefer an exact, predicate-matched fact already stored in the knowledge
      // graph. Questions without a unique structured match still use normal reasoning.
      if (isQuestion && this.knowledge) {
        const remembered = this.knowledge.answerQuestionFromMemory(resolvedInput);
        if (remembered && remembered.text) {
          if (remembered.subject) {
            this.dialogue?.setActiveSubject?.(remembered.subject);
          }
          await this.reply(remembered.text);
          return remembered.text;
        }
      }

      const res = await this.reasoning.process(resolvedInput, {}, null, taskTicket);
      let replyText = "";
      if (res && res.text) {
        replyText = res.text;
        await this.reply(res.text);
        const actionResults = await this.executeActions(res.text);
        if (actionResults && actionResults.length > 0) {
          const observation = `Observation from user interaction: ${actionResults.join("; ")}`;
          bus.emit("SYS_LOG", { type: "OBS", msg: observation });
        }
      }
      return replyText;
    } catch (e) {
      ErrorHandler.handleError("AgentCore", e, { action: "handleUser", txt });
      const errReply = "I encountered an internal error while processing your request. My cognitive stability has been adjusted.";
      await this.reply(errReply);
      return errReply;
    } finally {
      this.userTaskLedger?.finishTurn(taskTicket, this.goalManager?.goals);
    }
  }

  async executeActions(text) {
    if (!text || typeof text !== "string") return [];
    const actionRegex = /Action:\s*(\w+)\((.*?)\)/g;
    const matches = [...text.matchAll(actionRegex)];
    if (matches.length === 0) return [];

    // Step 17: Metacognitive Evaluation
    const evaluation = await this.reasoning.evaluateThought(text);
    if (evaluation.score < 0.3) {
      UI.log(
        "META",
        `Thought rejected (Score: ${(evaluation.score || 0).toFixed(2)}). Reason: ${evaluation.reason}`,
      );
      return [
        `Action execution blocked due to low metacognitive score: ${evaluation.reason}`,
      ];
    } else {
      UI.log(
        "META",
        `Thought approved (Score: ${(evaluation.score || 0).toFixed(2)}). Reason: ${evaluation.reason}`,
      );
    }

    const results = [];
    const rollbacks = [];
    let transactionFailed = false;

    for (const match of matches) {
      const [_, toolName, args] = match;

      // Step 18: Check Anti-Pattern Registry before executing
      const currentSDR = this.ctxSDR;
      const antiPattern = BitIntel.checkAntiPattern(toolName, currentSDR);
      if (antiPattern) {
        UI.log(
          "WARN",
          `Action [${toolName}] blocked by Anti-Pattern Registry. Reason: ${antiPattern.reason}`,
        );
        results.push(
          `Action execution blocked: Known anti-pattern (${antiPattern.reason})`,
        );
        continue;
      }

      try {
        UI.log("ACT", `Executing sub-action: ${toolName}(${args})`);
        const resObj = await ToolForge.use(toolName, args, {
          transactional: true,
        });

        if (!resObj) {
          const errMsg = `Fault: Action execution [${toolName}] returned null or is unavailable.`;
          BitIntel.recordAntiPattern(toolName, currentSDR, errMsg);
          transactionFailed = true;
          results.push(errMsg);
          continue;
        }

        const res =
          resObj.result !== undefined ? resObj.result : String(resObj);
        if (resObj.rollback) {
          rollbacks.push({ toolName, args, rollback: resObj.rollback });
        }

        // Check if result indicates failure
        if (
          resObj.error ||
          (typeof res === "string" &&
            (res.includes("Error:") ||
              res.includes("Failed to") ||
              res.includes("Fault:")))
        ) {
          BitIntel.recordAntiPattern(toolName, currentSDR, res);
          transactionFailed = true;
          results.push(res);

          // WIRE-03 FIX: Record episode
          if (this.episodicMemory) {
            const actionSDR = this.reasoning.forwardModel.encodeAction(
              `${toolName} ${args}`,
            );
            SDR.withTemp((rewardSDR) => {
              rewardSDR.b[1] = 1; // Negative reward
              this.episodicMemory.recordEpisode(
                currentSDR,
                actionSDR,
                rewardSDR,
              );
            });
            SDR.release(actionSDR);
          }

          break; // Stop executing further actions in this transaction
        }

        results.push(res);

        // WIRE-03 FIX: Record episode
        if (this.episodicMemory) {
          const actionSDR = this.reasoning.forwardModel.encodeAction(
            `${toolName} ${args}`,
          );
          SDR.withTemp((rewardSDR) => {
            rewardSDR.b[0] = 1; // Positive reward
            this.episodicMemory.recordEpisode(currentSDR, actionSDR, rewardSDR);
          });
          SDR.release(actionSDR);
        }
      } catch (e) {
        ErrorHandler.handleError("AgentCore", e, {
          action: "executeActions",
          toolName,
          args,
        });
        const errorMsg = `Error executing ${toolName}: ${e.message || e}`;
        BitIntel.recordAntiPattern(toolName, currentSDR, errorMsg);
        results.push(errorMsg);

        // WIRE-03 FIX: Record episode
        if (this.episodicMemory) {
          const actionSDR = this.reasoning.forwardModel.encodeAction(
            `${toolName} ${args}`,
          );
          SDR.withTemp((rewardSDR) => {
            rewardSDR.b[1] = 1; // Negative reward
            this.episodicMemory.recordEpisode(currentSDR, actionSDR, rewardSDR);
          });
          SDR.release(actionSDR);
        }

        transactionFailed = true;
        break;
      }
    }

    if (transactionFailed && rollbacks.length > 0) {
      UI.log(
        "WARN",
        `Transaction failed. Rolling back ${rollbacks.length} previous actions...`,
      );
      for (let i = rollbacks.length - 1; i >= 0; i--) {
        const rb = rollbacks[i];
        try {
          await rb.rollback();
          UI.log("ACT", `Rolled back: ${rb.toolName}(${rb.args})`);
        } catch (e) {
          UI.log("ERR", `Failed to rollback ${rb.toolName}: ${e.message}`);
        }
      }
      results.push(
        `Transaction failed. Rolled back ${rollbacks.length} actions.`,
      );
    }

    if (transactionFailed) {
      // Epistemic Causal Counterfactual Evaluation on failed action execution
      if (this.counterfactualEngine && this.ctxSDR) {
        try {
          const alternateTools = ToolForge?.registry ? Array.from(ToolForge.registry.keys()).slice(0, 4) : [];
          const cfResult = this.counterfactualEngine.simulateCounterfactualBranch(
            "Action execution encountered failure; explore alternate policy branch",
            this.ctxSDR,
            alternateTools
          );
          const insight = cfResult?.counterfactualSentence || cfResult?.explanation;
          if (insight) {
            ThoughtLogger.appendScratchpad(`[Causal Counterfactual Reflection] ${insight}`).catch(() => {});
            if (this.workingMemory) {
              this.workingMemory.addToContext(insight);
            }
          }
        } catch (cfErr) {}
      }
    }

    return results;
  }
  async reply(txt) {
    bus.emit("SYS_DLG", { src: "AGENT", msg: txt });
    if (this.dialogue) {
      this.dialogue.recordTurn("AGENT", txt);
    }
  }
}
