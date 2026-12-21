# AGENTS.md - Development Goal Mandates & Guidelines

## Full Epistemic Autonomy & Zero Peer-Review Dependency (Engineering Mandate)
- **Autonomous Intelligence Core:** The digital entity is fundamentally autonomous, self-directing, and self-sufficient. It MUST NOT synchronously block, stall, halt, or depend on peer reviews (neither internal cortex interplay consensus nor external P2P swarm peer reviews) to make decisions, execute goals, synthesize thoughts, or advance its cognitive cycle.
- **Rationale & Engineering Choice:** Waiting or blocking on peer consensus or peer reviews creates unacceptable cognitive stalls, latency bottlenecks, and fragility in single-agent and disconnected environments. The entity's primary reasoning, deduction, action selection, and goal execution pipelines must proceed autonomously and instantly.
- **Asynchronous Telemetry Model:** All peer reviews, multi-cortex interplay debates, and swarm consensus mechanisms MUST operate strictly as non-blocking, fire-and-forget background telemetry or asynchronous advisory hints. The entity never postpones or aborts action due to absent or dissenting peer reviews.

## Swarm Gossip in Natural Language (Mandatory Architectural Requirement)
- **Intended Feature, Not a Bug:** Swarm gossip messages exchanged across peers MUST remain in **Natural Language**.
- **Rationale:** Exchanging natural language thoughts, hypotheses, and cognitive statements across the decentralized PeerJS P2P network proves and ensures that the autonomous digital entity actively learns, synthesizes, debates, and utilizes natural language in a multi-agent environment.
- **Protocol Directive:** Do NOT convert general `GOSSIP` payloads to raw binary or encoded SDR IDs. The entity must generate natural language thoughts via its cognitive graph (`generateSentence`) and ingest incoming peer gossip in natural language, subjecting it to epistemic consensus (BFT Semantic Debate) and natural language semantic ingestion.

## Core Architectural Guarantees
1. **Dependency Minimization:** The codebase is strictly standalone with zero external runtime dependencies apart from PeerJS for P2P WebRTC networking.
2. **Efficient Bitwise Memory Management:** Heavy reliance on low-level CPU bitwise operations (SDR, FastBitSet, LSH, Sparse Distributed Memory) and deterministic pool management (`SDR.acquire()` / `SDR.release()`).
3. **Octet Forest Hierarchy (L0-L3):** Semantic knowledge space is structured into 4 multi-tier levels (L0 Leaves, L1 Octet Clusters, L2 Forest Canopy Roots, L3 Meta Domains) with top-down selective attention and bitwise entropy monitoring.
4. **Compassionate Core:** Universal compassion and ethical awareness are hard-coded in the semantic foundation.



## Development, testing, and merge promotion

These mandates describe the digital entity's runtime autonomy; they do not waive human engineering review or repository quality controls. All code, test, workflow, and documentation contributions MUST follow:
- [CONTRIBUTING.md](./CONTRIBUTING.md)
- [Development, testing and merge quality gates](./docs/DEVELOPMENT_QUALITY_GATES.md)
- [Dialogue and Q&A validation matrix](./docs/QA_VALIDATION_MATRIX.md)
- [Cognitive regression and hostile-change defense](./docs/COGNITIVE_REGRESSION_DEFENSE.md)
- [CI signal efficiency and test reliability](./docs/CI_SIGNAL_EFFICIENCY.md)

A green workflow summary is not a merge decision. Validate the exact candidate, inspect reports, classify all failed/skipped/cancelled checks, and complete relevant post-merge QA.
