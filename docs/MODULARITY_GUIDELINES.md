# Modularity Guidelines

## 1. Philosophy: Pragmatic Modularity
Modularity should never be implemented for its own sake. In this project, modularity is a tool to achieve **maintainability, testability, and upgradeability** without sacrificing **computational efficiency and effectiveness**. We prioritize native, computationally efficient solutions over abstract, heavily layered architectures.

## 2. When Modularity is Beneficial
- **Decoupling Control Flow:** Using a lightweight Event Bus to decouple UI updates, logging, and orchestration from core logical processes. This ensures that UI rendering does not block the AI's execution thread.
- **Subsystem Encapsulation:** Grouping related tools (e.g., `MathTools`, `GraphTools`) or cognitive processes (e.g., `GoalManager`, `MetaprocessManager`) into distinct, manageable files. This prevents "God Objects" and makes the codebase easier to navigate and upgrade.
- **Pluggable Architecture:** Allowing new tools or memory structures to be registered dynamically without modifying the core orchestrator.
- **Reusable Utilities:** Abstracting common operations (e.g., hashing, random number generation, profiling) into shared utility modules that can be used across the application.

## 3. When Modularity is Harmful
- **Data Serialization Overhead:** Passing massive data structures (like Sparse Distributed Representations (SDRs) or the entire graph) by value (cloning/serializing) across an event bus or module boundaries. This destroys our O(1) and O(V/32) performance guarantees.
- **Over-Abstraction:** Creating too many layers of abstraction that obscure the underlying bitwise operations or add unnecessary function call overhead to hot loops (e.g., inside the VM or frame batcher).
- **Premature Modularization:** Splitting code into modules before the domain boundaries are clearly understood, leading to tightly coupled modules that are harder to maintain than a monolith.

## 4. The "Zero-Copy" Rule
To maintain extreme computational efficiency, data flow between modules must be **Zero-Copy**.
- Pass references to objects (like SDRs or nodes) rather than cloning them.
- Use shared memory structures (like `BitwiseAdjacencyMatrix`) where appropriate.
- The Event Bus should only carry lightweight payloads (e.g., IDs, strings, or references), never deep copies of large data structures.

