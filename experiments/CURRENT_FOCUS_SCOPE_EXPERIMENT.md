# Current-Focus Adaptive Retrieval Experiment

Status: design-only experiment branch; no production behavior is changed.

Related discussion: [Issue #55 — Full scale knowledge scan vs top relevant node scan](https://github.com/Dorson/Logic-Octopus/issues/55)

## Research question

Can a temporary, task-conditioned semantic focus scope retrieve the right information more reliably and with less work than the current autonomous-QA candidate paths, while preserving ambiguity, negative facts, conflicts, and second-order safety context?

The goal is not simply to lower candidate count. The goal is to preserve answer recall and safety coverage under a bounded compute budget, expanding the scope only when evidence says the current scope is insufficient.

Terminology: the core problem is best described as query-conditioned retrieval, adaptive scoped retrieval, or progressive widening. "Minimax" usually refers to adversarial decision-tree search, so it is not the most precise label for this retrieval problem.

## Findings from the current main branch

1. `src/cognition/CompositionalQAEngine.js` currently admits a bounded prefix of graph labels for tensor clean-up. PR #77's production-engine test shows a deterministic insertion-order boundary: a valid target at ranks 65 and later can be omitted from that prefix.
2. PR #77's read-only graph snapshot measured 36,106 of 36,665 eligible outgoing edges pointing to targets outside the first 65 eligible labels (98.48%). This demonstrates a structural coverage problem, not that every such edge is semantically correct for every question.
3. `src/memory/GraphManager.js` exposes `search(query, topK)`. It queries LSH for at most `max(30, topK * 10)` candidate IDs, scores those candidates, and returns top-K. If LSH returns no candidates, its fallback iterates the first 2,001 node IDs. That fallback is bounded, but remains insertion-order dependent and is neither exhaustive nor adaptive.
4. `src/intel/MemoryOrchestrator.js` already contains a richer bounded retrieval path in `findNeighbors(nodeOrSdr, allNodes, limit, categoryMask)`: cognitive-chunk localization, HNSW, LSH, semantic forest, keyword/BM25 two-stage RRF, a time-budgeted bit-sliced fallback, and semantic dilation. Its effective result limit is capped at 50 and candidate pool at 60. This is an existing implementation to benchmark and potentially reuse, not a reason to build a parallel index blindly.
5. PR #64 attempted to route autonomous QA through `graph.search(rawUnbound, 64)` and to cancel optional modifier/locator roles during tensor unbinding. Its earlier core-interaction run timed out during cross-turn testing, while its production cognitive audit timed out. Those runs are incomplete evidence, not proof of a code defect. The branch is also five commits behind main and should not be merged as-is.
6. PR #79's latest five-minute live audit was operationally healthy (4,366 events, no page/request errors or overflow; all eight operational gates passed), but natural QA did not yet demonstrate improved retrieval: 32 eligible assessments were all `INTERNAL_RETRIEVAL_MISMATCH`, mean similarity 0.4358; 39 were ineligible (26 prepositional-predicate, 8 optional-role, 2 predicative-complement, 2 missing explicit SVO, 1 ambiguous non-finite verb). None of the 71 assessments used structured memory. Therefore, its controlled structured-memory tests establish the routing contract, but not a natural-feed quality gain.

## Hypotheses

- H1: Removing insertion-order prefix selection improves candidate recall without increasing false-positive answer selection.
- H2: A tiered retrieval policy can preserve low latency on easy queries while expanding only when candidate evidence is insufficient, ambiguous, or safety-sensitive.
- H3: Existing multi-index retrieval in `MemoryOrchestrator.findNeighbors` may already provide a stronger starting point than a new search implementation.
- H4: Explicit graph relation evidence (subject + predicate + object edge) should be treated as a distinct, typed candidate source; it must not be mixed with untyped semantic similarity as though both had equal evidential status.
- H5: Safety-sensitive or high-impact tasks need a separate second-order context check, even when the narrow answer scope appears confident.

## Experimental arms

Use the exact same main commit, dataset snapshot, seeds, and browser/runtime settings for all arms.

- **A — Current baseline:** existing bounded candidate-prefix behavior.
- **B — Graph LSH search:** `GraphManager.search(rawUnbound, K)`, recording LSH candidate counts and whether the 2,001-node insertion-order fallback is invoked.
- **C — Existing multi-index retrieval:** `MemoryOrchestrator.findNeighbors` with its existing bounded candidate budget; do not silently change its production parameters.
- **D — Typed relation supplement:** add only graph neighbors whose structured predicate is compatible with the query; retain the baseline candidate source as a fallback, and preserve multiple values as ambiguity.
- **E — Adaptive focus scope:** staged budgets (for example 16 → 32 → 64 → 128 → 256 candidates), expanding only on empty/low-confidence results, insufficient top-result margin, conflict, or a safety trigger. Exact thresholds must be calibrated from A/B traces, not guessed in production.
- **Reference — Full eligible-candidate scoring:** run only in offline/test browser fixtures as a quality reference. Never use an unbounded production scan.

The first implementation should be an experiment adapter/harness. Do not change production retrieval until the benchmark shows which existing index/path is best.

## Current-Focus scope model

Represent each temporary scope as an ephemeral record with:

- task/query identity and normalized intent;
- explicit subject, predicate, object-role target and relation provenance;
- relevant active goal and task context;
- recent dialogue/context anchors when actually applicable;
- time, location, and actor context only when supplied and relevant;
- candidate IDs, source/index provenance, retrieval stage, similarity, relation compatibility, and confidence/margin;
- candidate/time/memory budget, expansion reason, and stop reason;
- safety-context links and any unresolved conflict/denial.

The scope is a temporary working set, not a new source of truth. It is discarded or reused only through a bounded cache with explicit expiry and invalidation. It must not write expected answers into memory or label its own retrieval as independent evidence.

## Adversarial and regression fixtures

- Relevant target at early, boundary, and very late graph insertion positions.
- High-similarity but wrong target; low-similarity but relation-correct target.
- Multiple objects for one subject-predicate pair: remain explicitly ambiguous.
- Positive fact plus stored denial/conflict: preserve the conflict; do not select one side by similarity.
- Missing, stale, and dangling graph edges: never manufacture a candidate fact.
- Empty LSH result: expose fallback behavior and progressively widen without relying on the first insertion-order slice.
- Optional modifiers, locators, prepositional predicates, complements, relative clauses, and generated presentation wrappers.
- Second-order danger: the direct answer appears harmless, but a linked downstream consequence changes the safety assessment.
- Empty, sparse, dense, noisy, and unrelated task contexts.
- Index/cache invalidation after fact correction, retraction, graph mutation, and reload.
- CPU/memory pressure and deadline expiry: stop safely and report insufficient coverage rather than silently claiming confidence.

Ground-truth targets must come from pre-existing structured facts or controlled fixtures independently of the query under test. Never inject the expected answer into the candidate pool.

## Measurements

For each arm, report:

- exact answer recall / Recall@K, precision, false-positive rate, and reciprocal rank;
- ambiguity, conflict, and denial preservation;
- second-order safety-context recall and missed-hazard rate;
- candidates scored, IDs returned by each index, duplicate rate, fallback and expansion counts;
- p50/p95/p99 latency, timeout rate, allocations/retained memory, and CPU time;
- query class, parse eligibility, role reconstruction quality, and structured-memory/tensor retrieval source;
- whether the result was actually used by natural autonomous cognition.

Separate parser eligibility from retrieval quality. A parse becoming eligible is not a successful retrieval. Internal consistency is not external verification.

## Promotion gates

A production change is eligible for a merge only after:

1. All unit, regression, type-check, build, and browser tests pass on the exact candidate head.
2. Paired A/B runs use an exact current-main baseline and the same graph snapshot, inputs, and seeds.
3. Retrieval quality improves materially over baseline, with no unacceptable false-positive or ambiguity regression.
4. Adaptive widening demonstrates bounded work and latency, including empty-index and worst-case conditions.
5. Corrections, retractions, negative facts, and conflicting facts remain correct across reload.
6. Second-order safety fixtures are not weakened by narrow retrieval.
7. A five-minute real browser audit confirms natural cognitive uptake, not merely a synthetic helper test; report the number of eligible natural QA assessments, exact matches, mismatches, scope expansions, and fallback use.
8. `verified=false` and `independentEvidence=false` remain unchanged for internal reconstruction.

A green workflow, boot success, or lower latency alone is not sufficient. If recall does not improve or safety coverage regresses, keep the change experimental and report the failure.

## Next implementation order

1. Add read-only instrumentation around the current QA candidate path and existing multi-index `findNeighbors` path.
2. Create deterministic fixtures that compare A/B/C against the full-search test reference.
3. Reproduce the empty-LSH insertion-order fallback and add progressive-widening candidate coverage tests.
4. Add typed relation and conflict/denial tests before wiring any path into autonomous QA.
5. Run exact-source browser A/B, then a five-minute production-preview feed audit.
6. Only then consider a narrowly scoped production change.


## Additional hot-path scan inventory (main snapshot: 2026-12-18)

This is a first-pass static inventory from the current `main` source. Runtime frequency is not inferred solely from the presence of a loop; each call path must be instrumented in the browser.

### High-priority candidate paths

1. **Reverse structured-fact lookup — `src/agent/KnowledgeManager.js:answerQuestionFromMemory()`.** For `targetRole === "SUBJECT"`, the current path loops through every graph node and checks its outgoing edges for matching predicate/object candidates (including negative claims). `AgentCore.handleUser()` calls `answerQuestionFromMemory()` during the normal question turn. This is a user-facing reverse-query path and the strongest first target for a typed reverse-relation index. Preserve multi-match ambiguity, negative assertions, locators, and conflict output exactly.
2. **Topological analog fallback — `src/cognition/TopologicalRuleEngine.js:inferRelationalClosure()`.** When either endpoint is absent, it scans all graph nodes and scores SDR overlap plus a few label heuristics. `FocusedThoughtChainEngine` invokes it in its topological-reasoning method. This is an on-demand reasoning path; replace only after a retrieval-quality comparison, since analog selection changes reasoning semantics.
3. **Graph search empty-index fallback — `src/memory/GraphManager.js:search()`.** An empty LSH candidate set causes an insertion-order walk of up to 2,001 IDs. This is bounded but has arbitrary coverage. Instrument empty-index rate and compare progressive widening against a full-search offline reference.
4. **Unknown-concept forage — `src/engine/FocusedThoughtChainEngine.js:forageUnknowns()`.** A direct hash lookup is attempted first, then up to 512 graph labels are checked by substring for each unresolved term. `formulateThoughtChain()` invokes foraging on the unknown concepts in each thought chain. This path can multiply its bounded cost by the number of unknown terms; test indexed fuzzy retrieval against substring precision to avoid wrong concept capture.

### Medium-priority bounded fallback paths

- **Active curiosity** in `src/agent/AgentCore.js`: every 5 seconds, when idle and high entropy, it selects a focus node from active chunk/section candidates, but can fall back to the first 201 graph nodes if those are empty.
- **Subconscious planning** in `src/agent/CognitionManager.js`: if `activeNodeSet` is empty, it inspects the first 64 nodes for a salient seed.
- **Epistemic graph audit** in `src/intel/ContextualTruthValidator.js:auditGraphEpistemics()`: chunk and active-section candidates are preferred; otherwise it audits the first 500 nodes. The audit is time-sliced, but its fallback sample is insertion-order biased.
- **Unknown definition forage** and **probabilistic classification** are task-scoped, bounded scans; instrument before treating them as continuous-loop bottlenecks.

### Batch/maintenance scans — do not optimize first

- `KnowledgeManager.getStructuredConflictSummary()` performs an initial graph scan once, then updates from `conflictDirtyNodeIds`. This is a useful incremental-cache pattern to preserve and study.
- `LivingMemoirManager.synthesizeSessionReflection()` scans graph nodes during end-of-session/autobiographical reflection, then keeps only four top nodes per thematic chapter. It is a batch ranking task, not equivalent to per-turn retrieval.
- `PersistenceManager` serializes the whole graph; this is a snapshot operation.
- `KnowledgeAbstraction` samples a bounded first-40-node prefix for its small-graph bootstrap path; it is bounded but may bias abstraction toward early nodes.
- UI lattice/statistics, diagnostics, and explicit graph-inspection tools may legitimately traverse large sections when called.

### Reverse-relation indexing design constraint

`GraphManager.addNeighbor()` maintains typed outgoing arrays `oIds/oNames/oRels` and marks the source node dirty. The bitwise adjacency matrix's directed reverse structure is populated only for the small `DIRECTIONAL_RELS` set (`is_all`, `is_singular`, `causes`, `prevents`, `greater than`, `part of`, `associated_cause`), not for arbitrary fact predicates such as `measures`. Therefore the existing reverse-directed matrix cannot safely replace the current all-relation subject scan by itself.

A candidate reverse index must cover **all typed graph relations** while remaining synchronized for:
- new edges and relation upgrades in `addNeighbor()`;
- edge removal, node removal, and source-node mutation;
- imports/reloads and legacy persisted graphs;
- duplicate-edge and relation-upgrade semantics;
- negative fact relation labels and locator-scoped encodings.

A robust experiment can build a read-only reverse index from the graph snapshot at test startup, compare it with the current full scan for exact equality (positive/negative/locator/conflict outputs), and measure build cost plus per-query latency. Only after parity passes should incremental maintenance be tested. The full-scan implementation remains the offline oracle.

### Refined first implementation target

Start with `KnowledgeManager.answerQuestionFromMemory()` reverse SUBJECT retrieval rather than broad graph-wide optimization:
1. Capture exact outputs from the existing full scan across positive, negative, multiple-match, locator, conflict, and no-match cases.
2. Build an offline/read-only reverse-relation index for those fixtures and prove exact parity.
3. Add adversarial graph sizes and node insertion permutations; answer sets must be invariant to insertion order.
4. Measure index build/update cost, p50/p95 query latency, candidate count and memory overhead.
5. Exercise persistence/reload, corrections and retractions before wiring the index into production.
6. Keep the existing scan as test oracle; do not lower safety or ambiguity requirements to increase apparent recall.

This focused test will provide a concrete answer to issue #55: a dynamic working scope can be fast, but its candidate set must be generated from the query's relation and graph structure—not from whichever nodes happen to appear first.
