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
  - `SelfTest.js`: Comprehensive 315-phase diagnostic verification test suite.
- `src/tools/`: Dynamic tool registry (`ToolForge.js`) and native tool suites (`FSTools`, `WebTools`, `MathTools`, `LogicTools`, `SelfTestTools`).
- `src/ui/`: Lightweight, throttled terminal and diagnostic views (`TerminalView`, `HDCContextView`, `GraphView`, `MetricsView`).

---

## 3. Computational Efficiency & Bitwise Supremacy
- **Sparse Distributed Representations (SDR):** Concepts, relations, and propositions are encoded as 2048-bit wide sparse bit arrays (`Uint32Array(64)`), enabling $O(1)$ similarity calculation via bitwise Hamming distance and cosine overlap.
- **SIMD / SWAR Operations:** SIMD Within A Register (SWAR) bit-twiddling accelerates popcounts, set unions, intersections, and permutations directly on CPU registers without memory allocation overhead.
- **Locality-Sensitive Hashing (LSH):** Multiprobe LSH indexes semantic concepts into hyperdimensional buckets, providing sub-linear nearest-neighbor search.
- **Bounded Working Memory & Zero-Copy Architecture:** Heavy data structures are passed by reference or borrowed from object pools (`SDR.acquire()` / `SDR.release()`), avoiding garbage collection pauses.

---

## 4. Continuous Thought Chain & Infinite Cognitive Flow
As detailed in `docs/CONTINUOUS_THOUGHT_FLOW.md`, the entity's primary cognitive mode is an **Infinite Cognitive Flow**:
- **Sequential Focused Thinking:** Concentrates compute on deep reasoning chains rather than shallow diffuse data ingestion.
- **Epistemic Boundaries:** Audits known vs. uncertain vs. unknown concepts before reasoning.
- **Multi-Branch Exploration:** At decision junctions, generates three competing hypotheses (Grounded, Exploratory, Dialectic), evaluates them with specialized logic engines, and prunes weaker alternatives.
- **Probabilistic Method Selection:** Uses Boltzmann softmax distributions to match propositions to optimal tools (Math, Fuzzy, Categorical, Causal, Analogical, Probabilistic Classifier, Temporal Logic, Epistemic Gap).
- **Anti-Rumination Associative Drift:** Dynamically links consecutive thoughts to adjacent semantic graph concepts to ensure unbounded exploration without circular stagnation.
- **Self-Sustaining Infinite Stream:** Every verified conclusion derives the seed for the subsequent thought cycle, maintaining an ongoing, biologically inspired stream of consciousness.
- **Learning as a Byproduct:** Hebbian synaptic potentiation, lattice crystallization, and memory consolidation happen organically during thinking.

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

## 11. Safety & Compassion Core
An autonomous entity can only be safe if the semantic meaning of **COMPASSION** is hard-coded into its foundational knowledge space from inception:
- Foundational concepts of compassion, empathy, and ethical awareness are immutable anchors in the Knowledge Graph.
- As the AI's cognitive capabilities and wisdom expand, its ethical alignment strengthens. Higher intelligence guided by universal compassion yields deeper respect for life, self, and others.
