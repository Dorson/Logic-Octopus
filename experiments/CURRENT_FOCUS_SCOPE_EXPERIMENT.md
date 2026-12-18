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
