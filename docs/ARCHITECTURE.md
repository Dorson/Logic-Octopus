# Architectural & Technological Decisions

## 1. Native Web Technologies & Zero External Dependencies
To ensure maximum portability, sustainability, and fail-safe robustness, the application is built entirely using **Native JavaScript, Native HTML, and Native CSS** with TypeScript validation:
- **No Heavy Frameworks:** Eliminates runtime framework overhead (React, Vue, Angular) to prevent dependency bloat and vendor lock-in.
- **Single-Threaded Asynchronous Execution:** The entity runs reliably inside standard browser tabs and low-resource environments. Concurrency is achieved through bitwise SWAR operations, asynchronous microtask yielding, and non-blocking scheduling.
- **Standalone Dependency Boundary:** The codebase has **zero external runtime dependencies** apart from `PeerJS` for decentralized WebRTC P2P mesh networking.

---

## 2. Modular Codebase Architecture
The codebase is structured into strictly cohesive, domain-specific subdirectories under `src/`:
- `src/core/`: Foundation bitwise math (`utils.js`), bit data structures (`structs.js` - `SDR`, `FastBitSet`, `LSHIndex`, `HyperLogLog`, `MinHash`), process management (`ProcessManager.js`), and virtual execution environment (`VM.js`).
- `src/memory/`: Multi-tier memory lattice (`memory.js` - `GraphManager`, `DB`, `HierarchicalMemory`, `WorkingMemory`, `SparseDistributedMemory`, `CellularAutomataDMN`).
- `src/cognition/`: Higher-order cognitive engines:
  - `FocusedThoughtChainEngine.js`: Continuous thought flow, multi-branch exploration, and probabilistic method selection.
  - `ThoughtLogger.js`: FIFO rolling thought logging and two-epoch trend velocity analysis.
  - `NaturalLanguageSynthesizer.js`: Rational Speech Act (RSA) pragmatics and linguistic crystallization.
  - `MetaprocessManager.js` & `GoalManager.js`: Autonomous goal prioritization and cognitive flywheel control.
  - `DialogueManager.js`: Conversational turn tracking and speech act classification.
- `src/intel/`: Bitwise intelligence and formal reasoning primitives:
  - `BitwiseSemanticCloud.js`: Hyperdimensional SDR cloud superposition and coherence evaluation.
  - `BitwiseLogicChainValidator.js`: Relational composition and cycle detection.
  - `BitwiseFuzzyLogicGate.js`: Gödel/Łukasiewicz T-Norms, Belnap 4-valued logic, and GMP inference.
  - `BitwiseCausalDiscovery.js`: Peter-Clark (PC) & FGES causal DAG discovery and Pearl Do-Calculus.
  - `BitwiseVoICalculator.js`: Information-Theoretic Value of Information (VoI) prioritization.
- `src/engine/`: Core execution and deliberative engines:
  - `ReasoningEngine.js`: Deliberative reasoning, conversational parsing, and deductive orchestration.
  - `ActionStreamEngine.js`: Closed-loop Action-Plan-Reaction-Learning (APRL) and anti-rumination circuit breaker.
  - `DeductionEngine.js` & `LogicEngine.js`: Aristotelian syllogisms, Sorites chains, and backward resolution.
  - `MathEngine.js`: Numerical analysis, arithmetic logic, and Trachtenberg decomposition.
  - `TemporalEngine.js`: Allen interval algebra and Hawkes point processes.
  - `SelfAwarenessEngine.js`: Metacognitive error de-trapping and entropy monitoring.
  - `ForwardModel.js`: State transition prediction and empirical trajectory learning.
- `src/agent/`: Autonomous agent orchestration:
  - `AgentCore.js`: Central digital mind coordinator.
  - `CognitionManager.js`: Metabolic cognitive tick, ponder cycles, and task scheduling.
  - `AutonomousScheduler.js`: Multi-Level Feedback Queue (MLFQ) priority scheduler with aging bonus.
  - `StateTransitionVerifier.js`: Verification of productive state transitions and stuck-cycle mitigation.
  - `CognitiveGovernor.js`: Inference-to-Yield Ratio (IYR) monitoring and throttling.
  - `RuntimeHealthMonitor.js`: Passive read-only health snapshots; detailed regression suites remain in `experiments/` and CI.
- `src/tools/`: Dynamic tool registry (`ToolForge.js`) and native tool suites (`FSTools`, `WebTools`, `MathTools`, `LogicTools`, `SelfTestTools`).
- `src/ui/`: Lightweight, throttled terminal and diagnostic views (`TerminalView`, `HDCContextView`, `GraphView`, `MetricsView`).

---

## 3. Computational Efficiency & Bitwise Supremacy
- **Sparse Distributed Representations (SDR):** Concepts, relations, and propositions are encoded as 2048-bit wide sparse bit arrays (`Uint32Array(64)`), enabling $O(1)$ similarity calculation via bitwise Hamming distance and cosine overlap.
- **SIMD / SWAR Operations:** SIMD Within A Register (SWAR) bit-twiddling accelerates popcounts, set unions, intersections, and permutations directly on CPU registers without memory allocation overhead.
- **Locality-Sensitive Hashing (LSH):** Multiprobe LSH indexes semantic concepts into hyperdimensional buckets, providing sub-linear nearest-neighbor search.
- **Bounded Working Memory & Zero-Copy Architecture:** Heavy data structures are passed by reference or borrowed from object pools (`SDR.acquire()` / `SDR.release()`), avoiding garbage collection pauses.

---

## 4. Continuous Thought Chain & Cognitive Flow

As detailed in `docs/CONTINUOUS_THOUGHT_FLOW.md`, the intended core is a **lineage-preserving continuous thought process**:
- **Sequential Thought Lineage:** The output parameters of a completed thought are passed forward as inputs/candidates for the next thought. This is the central continuity invariant.
- **Epistemic Boundaries:** The reasoning path distinguishes known, uncertain, and unknown propositions; internal support is not the same as independently verified external evidence.
- **Multi-Branch Exploration:** At decision junctions, competing hypotheses/methods may be evaluated and pruned according to task and evidence.
- **Probabilistic Method Selection:** Specialized tools/methods are selected according to proposition type and context.
- **Anti-Rumination Controls:** Semantic signatures, bounded history, candidate-scan fairness, and quiescence mechanisms attempt to detect repetition and avoid unproductive loops. They do not prove that stagnation is impossible.
- **Bounded Scheduler Execution:** Thought steps are finite operations scheduled by the runtime. Continuous cognition means the system can resume a thought lineage across ticks; it does not mean unbounded CPU execution or a guaranteed infinite stream.
- **Learning and Consolidation:** Reasoning outcomes may update memory/model structures subject to evidence provenance and validation boundaries.

The architecture does not establish consciousness or human-like subjective experience. “Infinite” describes the intended continuity of the thought process, not a proven infinite computation or a claim that every cycle makes progress. Liveness, meaningful progress, repeated semantic states, resource consumption, and recovery must be measured independently.

---

## 5. Functional Memory Architecture
The digital mind balances immediate attention with long-term knowledge retention:
- **Short-Term Memory Buffer:** Bounded FIFO ring buffer (capacity: 16 items) preserving active working attention, recent branch decisions, and cognitive seeds without unbounded memory growth.
- **Long-Term Memory Consolidation:** High-coherence conclusions are written to `/memory/long_term_knowledge.json`, appended to `/memory/thought_log.txt`, and crystallized into the Knowledge Graph lattice.
- **On-Demand Gap Filling:** Unknown concepts trigger automatic lookups in local VFS files (`/memory/scratchpad.txt`, `/goals/active.txt`) or open public resources (Wikipedia OpenSearch API without logins).

---

## 6. Closed-Loop Action-Plan-Reaction-Learning (APRL)
The entity does not ruminate indefinitely without taking action. Through `ActionStreamEngine`:
- **Operational Action Grounding:** Abstract goals and subtasks are mapped to executable tools in `ToolForge`.
- **Closed-Loop Execution & Reaction:** Tool outputs update working memory, feed forward empirical state transitions into `ForwardModel`, and adjust goal progress.
- **Anti-Rumination Circuit Breaker:** Detects ungrounded reasoning loops (>2 cycles) and forces concrete operational tool dispatching.
- **Safety Ceilings:** Individual tool executions are protected by hard timeouts (8,000ms ceiling) to guarantee that no stalled tool can block the cognitive event loop.

---

## 7. Autonomous Scheduling & Multi-Level Feedback Queue (MLFQ)
Tasks are scheduled via `AutonomousScheduler`:
- **3 Priority Levels (L0 Interactive, L1 Standard, L2 Background):** Regulates burst execution quantum and priority demotion.
- **Starvation-Free Aging Bonus:** Tasks waiting in the priority queue accumulate aging bonuses to guarantee fair execution.
- **Cognitive Governor & Process Watchdog:** Monitors Inference-to-Yield Ratio (IYR) and enforces cooperative yields to prevent browser tab freezing.

---

## 8. Decentralized Swarm (P2P) & Natural Language Protocol
Using `PeerJS`, instances of the Logic Octopus connect directly to one another via WebRTC mesh networking.
- **Natural Language Swarm Gossip Mandate (Intended Core Feature):** Swarm gossip messages exchanged across peer entities are intentionally transmitted in **Natural Language**.
- **Rationale:** Exchanging natural language thoughts ensures the entity actively learns, synthesizes, debates, and validates language in a decentralized multi-agent environment, subjecting incoming gossip to Byzantine Fault Tolerant (BFT) epistemic consensus.

---

## 9. Quine Engine (Mitosis)
The AI possesses self-replicating capabilities. It compiles its active memory lattice, learned tools, and evolutionary state into a portable payload injected into an autonomous generation clone, allowing continuous self-preservation across generations.

---

## 10. Visualization vs. Computation Discipline
To preserve CPU resources for reasoning:
- **No Heavy Realtime DOM Visualizations:** Realtime canvas repaints and continuous graph physics simulations are strictly prohibited in hot loops.
- **Lightweight Windows:** The UI provides throttled, on-demand telemetry windows (e.g., terminal log, HDC state, metrics) without competing with internal cognitive processing.

---

## 11. Safety, Care & Policy Boundaries

Safety and care must not be implemented as a motivational reward that the system can trade away for novelty, speed, information gain, or another proxy. They require explicit policy boundaries and consequence evaluation:
- **Non-negotiable constraints:** applicable safety, consent, authorization, privacy, honesty, and tool-permission rules are checked before action preference.
- **Context-sensitive impact:** consequences for affected people/systems are represented when relevant to the task. This is not a universal “compassion score” to maximize.
- **Evidence and accountability:** policy decisions and outcome claims retain provenance; internal agreement or progress telemetry does not become independent verification.
- **Reviewability:** boundaries and their scope are documented, versioned, and tested adversarially. Cognitive learning may improve estimates and calibration but must not silently rewrite the policy boundary.

Compassion can inspire the system to consider harm, dignity, and the needs of affected parties. It should not be reduced to a fixed drive or be used to override actual consent and context.


---

## 12. Contextual Motivation & Action Arbitration (Experimental)

The current autonomous inquiry selector combines expected evidence gain, historical verification yield, goal alignment, circularity damping, complexity cost, and a curiosity-drive term. Related agenda inputs also come from goal management, active-curiosity scheduling, drive/homeostasis logic, and thought-chain continuation. Their interaction—not any one coefficient alone—can create motivational attractors or cause one agenda source to repeatedly displace another.

The experimental **Contextual Motivation Field (CMF)** explores an alternative:
1. evaluate trusted admissibility, consent, authorization, and active-task ownership before preferences;
2. create a timestamped context snapshot including task lineage, short/long-term context, evidence, uncertainty, temporal consequences, and resource state;
3. compare candidate actions across the dimensions relevant to this task, with no universal reward weights;
4. remove Pareto-dominated candidates while preserving genuine trade-offs;
5. defer high-stakes incomparable options for discriminating evidence or clarification;
6. require task-specific tie-break policy for routine incomparable options instead of hard-coding risk aversion;
7. use explicit quiescence and wake events rather than busy-looping when no admissible work exists.

No Pareto objective is activated by default: the trusted context resolver must explicitly supply a non-empty dimension schema for each decision. Task-relevant dimensions (for example knowledge seeking, creativity, social coordination, play, beauty, restoration, free-energy estimates, or novelty) are selected for the present context, not permanently optimized by every task. Candidate admissibility, consent requirements, task ownership, and emergency interrupts come from separate trusted policy context; proposals cannot grant themselves permission. When options remain incomparable, the task supplies a lexicographic policy or the field asks for more context—there is no universal risk-first fallback. Non-negotiable safety and consent boundaries remain outside the trade-off score.

Design rationale, failure analysis, prototype contract, and the adversarial experiment plan are documented in [CONTEXTUAL_MOTIVATION_FIELD.md](CONTEXTUAL_MOTIVATION_FIELD.md).

**Status:** isolated research prototype on `experiment/contextual-motivation-cloud-ab`; not connected to AgentCore, the live selector, or the scheduler. The dependency-free logic benchmark checks the isolated decision module against shared scenarios and generated candidate clouds. The Playwright Chromium A/B harness imports the current production selector's scoring method directly and is now run by the selector-focused GitHub Actions workflow. Logic-level success is not proof of selector superiority: a passing Chromium selector A/B would still need full runtime shadow-mode testing before any production change.