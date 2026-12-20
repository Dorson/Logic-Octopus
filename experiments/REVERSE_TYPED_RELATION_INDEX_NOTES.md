# Reverse typed-relation index — research and integration notes

## Current bottleneck

The SUBJECT-targeted branch of `KnowledgeManager.answerQuestionFromMemory()` originally scanned every node in `graph.nodes.values()`. For each possible subject and each candidate verb it scanned outgoing `oIds/oRels` to find positive target matches, then scanned the same subject again for supported negative bundles.

The full scan remains the correctness oracle. It handles:
- Positive edges such as `measures -> airflow`.
- Negative edges such as `not_do_measures -> fact_negation:do:measures:humidity|knots`.
- Multiple candidate verbs and object spellings.
- Typed unit/location qualifier edges attached to a matched positive subject/object claim.
- Legacy `oNames` fallback when the target node is unavailable.
- Filtering out generic pronouns, sentence nodes, locator bundles and negation bundle nodes as candidate subjects.
- Existing deduplication semantics by normalized subject label, verb and object.
- Existing graph insertion order for first-match decisions and original negative-style precedence.

## Reverse-index design and measured synthetic result

The derived index maps:

`(relation, normalized object label) -> Set<source node IDs>`

Positive relations use the normalized target-node label. Negative relation entries parse the object from the existing `fact_negation:<style>:<verb>:<object>|...` bundle.

A query unions candidate IDs for every candidate verb/object and supported negative style. Candidates are then ordered by original graph insertion order and passed through the same final outgoing-edge matcher. This preserves first-match and duplicate-subject semantics.

The research benchmark used 30,003 graph nodes, 30,000 outgoing edges, 150 candidate subjects and 80 repeated queries:
- Snapshot build: 28.67 ms.
- Full scan: 4,072.79 ms for 80 queries.
- Indexed query loop: 31.20 ms for 80 queries.
- Including one snapshot build: 59.87 ms versus 4,072.79 ms for this synthetic workload (about 68x lower total time).

This is not a claim that the deployed application is 68x faster. The benchmark isolates repeated reverse-relation lookup in a deliberately sparse synthetic graph. Real performance depends on relation distribution, query frequency, graph mutation frequency and index build cost.

## Graph mutation invalidation groundwork

The index must never answer from a stale graph snapshot. The following main-world-graph mutation paths are now routed through or covered by `GraphManager.relationVersion`:

- `GraphManager.setNode()` conservatively advances the relation generation on insertion and replacement, including same-object replacement after in-place relation changes.
- `addNeighbor()`, `updateNeighborRelation()`, `removeNeighbor()`, and `removeNode()` advance it on relation/topology changes.
- `_mergeNodes()` transfers outgoing relations through `addNeighbor()`, relinks incoming references, then removes the source through `removeNode()`.
- Incremental localized neighbor discovery advances the relation generation when it adds edges.
- Both VocabularyManager placeholder graduation and the legacy SemanticSpace fallback rename through `updateNodeLabel()`.
- Hierarchical `part_of` links use `addNeighbor()`; DeductionEngine relation upgrades use `updateNeighborRelation()`; MemoryOrchestrator pruning uses `removeNeighbor()`.
- State import, full state wipe and BackupView file restore all clear through `GraphManager.clearNodes()`; the clear also drops the cached snapshot.
- Persistence hydration uses `setNode()`, so each imported node and its preloaded relations participates in invalidation.

The remaining raw relation-array mutations found in `WorkingMemory`, `HierarchicalMemory`, SOM and other separate cognitive stores are not the `agent.graph.nodes` scanned by this KnowledgeManager path. They are not main-world-graph index writers.

The `relationVersion` signal is intentionally conservative: `setNode()` increments even if only unrelated node fields changed. That may trigger extra rebuilds, but it avoids trusting undetectable in-place relation-array mutations. Scalar changes that do not alter labels or relation topology can continue to increment the broader `graph.version` without invalidating the relation index.

## Production integration (PR #131, pending validation)

`src/memory/ReverseTypedRelationIndex.js` is now the shared implementation used by the experiment tests and production `KnowledgeManager` path.

The production cache is:
- Built lazily on the first SUBJECT recall after a graph relation-generation change.
- Stored on the owning GraphManager, so multiple KnowledgeManager reads reuse one snapshot.
- Rebuilt only when `relationVersion` changes (or `graph.version` for plain test graphs).
- Released on `GraphManager.clearNodes()`.
- Bounded to 50,000 source nodes and 250,000 scanned outgoing edges. If either budget is exceeded, a build fails, or the snapshot is unavailable, the exact original full scan is used instead.
- Exposed through small diagnostic counters on KnowledgeManager: rebuilds, cache hits, fallbacks, source nodes, scanned edges, indexed entries, candidate subject count and measured build/lookup time.

The final subject/edge/qualifier matching remains the original KnowledgeManager implementation. Only its candidate-subject enumeration is narrowed; conflict resolution, typed unit/location filters, negative-claim parsing, response wording and memory mutations are unchanged.

Validation currently includes:
- Research parity fixtures for positive and negative claims, all supported negative styles, typed units/locations, legacy `oNames` fallback, duplicate subject labels, graph insertion order and actual KnowledgeManager output.
- Production integration tests for cache reuse, `relationVersion` invalidation, typed qualifier answers, polarity conflict preservation, graph clear release and over-budget full-scan fallback.
- A pinned exact-base/candidate production Chromium test that compares the six-turn typed-locator dialogue, verifies candidate reply equality with baseline, confirms that the candidate actually used the reverse index, and checks that the live subject candidate count is smaller than the graph source-node count. The subject query is measured while autonomous scheduling is paused so unrelated graph mutations cannot invalidate the snapshot between answer and diagnostics.

The index remains subordinate to the original full scan. Any mismatch, failed build or budget overflow must fall back rather than return a partial candidate set.

## Remaining acceptance gate

Do not call the cache a performance improvement until exact-head CI and the pinned browser report confirm:
1. Full unit/logic/build/type checks pass.
2. Indexed production answers equal the baseline full-scan answers for positive, negative, conflict, unit and location cases.
3. The live browser actually uses the reverse index and reports a smaller candidate subject set than total graph nodes.
4. The cached snapshot generation equals the live GraphManager relation generation at the measured query.
5. The over-budget path returns the same result via full scan.
6. No new browser errors, relation leaks or memory-growth side effects appear.

Issue #55 remains broader than this index: full-graph retrieval scope, reverse typed relation lookup and cognitive relevance are separate concerns. The reverse index only reduces candidate enumeration for structured SUBJECT recall; it does not improve the quality or independent evidential status of stored claims.
