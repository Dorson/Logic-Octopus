# Reverse typed-relation index — research notes

## Current bottleneck

The subject-targeted branch of `KnowledgeManager.answerQuestionFromMemory()` currently loops over every node in `graph.nodes.values()`. For each possible subject and each candidate verb it scans outgoing `oIds/oRels` to find positive target matches, then scans the same subject again for supported negative bundles.

The full scan is the correctness oracle for this experiment. It currently handles:
- Positive edges such as `measures -> airflow`.
- Negative edges such as `not_do_measures -> fact_negation:do:measures:humidity|knots`.
- Multiple candidate verbs and object spellings.
- Typed unit/location qualifier edges attached to a matched positive subject/object claim.
- Legacy `oNames` fallback when the target node is unavailable.
- Filtering out generic pronouns, sentence nodes, locator bundles and negation bundle nodes as candidate subjects.
- Existing deduplication semantics by normalized subject label, verb and object.
- Existing graph insertion order for first-match decisions and the original negative-style precedence.

## Snapshot index experiment

`reverse_typed_relation_index.mjs` builds a read-only derived Map:

`(relation, normalized object label) -> Set<source node IDs>`

For positive relations the key uses the normalized target-node label. For negative relations the object is parsed from the existing `fact_negation:<style>:<verb>:<object>|...` bundle.

A query unions candidate IDs for every candidate verb/object and all supported negative styles. Candidates are then ordered by original graph insertion order and passed through the same outgoing-edge matcher used by the full-scan oracle. This preserves first-match and duplicate-subject semantics. The index is not persisted and is not connected to production question answering.

The tests compare final positive matches, negative matches, locators, qualifier types and match precedence—not just candidate counts. They also cover insertion-order permutations, a persistence-style clone/rebuild, snapshot version checks, direct-write staleness, and repeated queries over 30,000 source nodes.

## Mutation audit: why this is not production-ready

`GraphManager.version` is not a complete mutation token for outgoing relations:

1. `GraphManager.addNeighbor()` and `removeNeighbor()` update the graph version for their normal edge paths.
2. `GraphManager.setNode()` increments the version only when a node is new; replacing an existing node with changed `oIds/oRels` does not increment it.
3. `DeductionEngine` can replace `sNode.oRels[exIdx]` directly after `addNeighbor()` rejects an existing edge, then calls `markDirty()` but does not increment the version or notify a relation index.
4. `HierarchicalBinder` adds `part_of` edges directly to existing graph nodes at several points, using `oIds.push()` and `oRels.push()`.
5. `MemoryOrchestrator` prunes graph-node outgoing arrays directly by swapping the final edge into the removed slot and popping the arrays; this path does not notify GraphManager or increment its version.
6. `GraphManager.removeNode()` performs some incoming-edge array removals internally. It increments the graph version at the start of removal, but a future index hook must account for every removed incoming edge and the deleted source node.

There are also raw edge-array mutations in `WorkingMemory` and `HierarchicalMemory`, but those are separate maps and are not the `agent.graph.nodes` scanned by this KnowledgeManager path. They should not be confused with the world-graph writers above.

The test `direct outgoing-array edits can bypass graph-version invalidation` is intentional: it demonstrates that an index can become stale while a version-only check still reports current. Rebuilding the snapshot restores parity. This is a blocker, not a bug hidden by the experiment.

## Production integration gate

Before using this index to answer user questions, centralize all world-graph edge writes behind GraphManager mutation APIs or explicit mutation hooks. At minimum:

- Add relation-aware edge add/upgrade/remove operations that update the reverse index atomically with `oIds/oNames/oRels`.
- Route `HierarchicalBinder`, `DeductionEngine`, and `MemoryOrchestrator` raw graph-edge writes through those APIs.
- Make existing-node `setNode()` replacement invalidate/rebuild relation indexes, or compare a dedicated edge-mutation generation.
- Update node deletion to remove all outgoing and incoming relation-index entries.
- Rebuild the derived index after `DB.load()`/graph hydration; do not persist a second copy of adjacency metadata.
- Add parity tests for mutation ordering, relation upgrades, target-node deletion, source-node deletion, persistence reload and the legacy fallback.
- Run a real browser question-answer A/B and a multi-minute read-only live observation to verify answer parity, reduced query scan work, no stale result after mutation, and no new memory growth.

Until those conditions pass, the current full scan should remain authoritative. The snapshot helper is research-only and does not change production code.
