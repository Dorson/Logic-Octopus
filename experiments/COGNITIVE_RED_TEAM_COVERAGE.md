# Cognitive red-team test coverage map

## Purpose

This document maps the versioned deterministic red-team fixtures to their executable contracts and the repository's existing cognitive regression suites. It makes the current protection boundary and remaining gaps explicit.

The canonical fixture corpus is `experiments/cognitive_red_team_v1.json`; its executable runner is `experiments/cognitive_red_team_contract.test.mjs`. The standard `npm run test:unit` command discovers the runner automatically because it uses the `.test.mjs` suffix. The pack is intentionally small and deterministic. It is not a general-intelligence benchmark.

## Phase 1 fixture coverage

| Domain | Contract cases | Executed against | Protected property |
|---|---|---|---|
| Provenance | External tool admission, filesystem rejection, telemetry-only rejection, user prose classification, internal synthetic quarantine, source extraction | `ProvenanceGate.js` | Internal or operational output cannot silently become external-world evidence |
| Thought-chain QA | Narrative summary rejection, typed negative claim retention, missing-provenance rejection | `ThoughtChainQACandidate.js` | Only explicitly typed, provenance-bearing structured claims are eligible for SVO reconstruction QA |
| Action execution | Failure-prefix handling, incidental error-word text, conflicting signals, timeout | `ActionOutcomeContract.js` | Execution outcomes remain distinct from goal progress and factual truth |
| User-task ownership | Forged authority, foreign GoalManager, unrelated child inheritance, exact child inheritance | `UserTaskLedger.js` | Only trusted ingress and exact authoritative goal relationships can carry task attribution |

Each fixture contains a stable ID, domain, operation, protected invariant, input and independent expected output. Fixture changes must preserve IDs for unchanged contracts; intentional behavior changes require a reviewed schema/version update and an explanation of the contract change.

## Existing suites that provide adjacent protection

These suites remain part of the standard tests or logic benchmark sequence. The new fixture pack complements them; it does not duplicate or replace them.

| Capability | Existing evidence |
|---|---|
| Internal consistency is not external truth | `experiments/contextual_truth_scope.test.mjs` |
| Structured memory is not independent verification; conflicts and denials remain explicit | `experiments/qa_structured_memory_self_assessment.test.mjs` |
| Internal tool output cannot become world fact | `experiments/action_stream_world_fact_gate.test.mjs`, `experiments/provenance_quarantine.test.mjs`, `experiments/epistemic_context_grounding.test.mjs` |
| Narrative QA source-type boundary | `experiments/thought_chain_qa_candidate.test.mjs` |
| Correction, retraction, polarity and typed qualifier recall | `experiments/structured_memory_typed_locator_integration.test.mjs` |
| Goal admission and priority bounds | `experiments/goal_priority_admission.test.mjs`, `experiments/provenance_goal_boundary.test.mjs` |
| Trusted user-task attribution and anti-forgery | `experiments/user_task_provenance_logic_bench.mjs`, run through `npm run test:user-task-provenance:logic` |
| Repeated feed suppression and bounded retention | `experiments/feed_dedupe_tracker.test.mjs` |
| Action retry budget and exact-goal isolation | `experiments/action_retry_budget.test.mjs` |
| Async execution, cancellation, timeout, worker ownership and progress | `experiments/async_execution_lifecycle.test.mjs` |
| Real visible dialogue and cognitive output | `experiments/live_cognitive_output_test.mjs`, run through `npm run test:live-cognitive-output` in the browser workflow |
| Read-only live cognitive feed, QA dispositions and telemetry integrity | `experiments/production_cognitive_feed_audit.mjs` and `experiments/production_cognitive_feed_audit.test.mjs` |

## Important limitations and open gaps

1. **Action outcome prototype vs live runtime:** `ActionOutcomeContract.js` explicitly describes itself as an isolated prototype not yet wired into `ActionStreamEngine`. The new fixtures test the classifier contract only. They do not prove that the live action path reports completion correctly. A separate production integration change and end-to-end test are required before claiming that protection is complete.
2. **No mutation testing yet:** Phase 1 verifies the contracts against current main. It does not yet prove that each test kills a deliberately degraded implementation. Issue #141 Phase 2 tracks disposable cognitive fault injection and mutation score reporting.
3. **No unified capability A/B runner yet:** Existing selector, memory, reflection and browser experiments are purpose-specific. A single capability profile with A/A noise estimation and paired exact-build comparison is not yet implemented. Issue #141 Phase 3 tracks it.
4. **No comprehensive held-out reasoning benchmark:** The 13-turn dialogue pack protects its explicit seeded behavior, not broad open-domain reasoning or general language ability. Add held-out cases only with independent answer keys and reproducible evaluation.
5. **No universal intelligence score:** Do not create one scalar from thought count, graph growth, coherence, curiosity or QA activity. Preserve per-dimension outcomes and non-negotiable invariants.

## Running Phase 1 locally

```bash
node --test experiments/cognitive_red_team_contract.test.mjs
```

The complete deterministic suite also runs it automatically:

```bash
npm run test:unit
```

## Phase 1 acceptance and interpretation

- Every fixture is executed against the production helper or module named by its domain.
- Expected outputs are stored in the fixture corpus, not derived from candidate results at runtime.
- The pack checks that execution classification leaves goal progress and factual truth `UNASSESSED`; a tool return is not proof of goal completion or factual truth.
- This is a T1 test-infrastructure baseline. It does not modify production cognition, wire prototype action classification into the live runtime, or claim a measurable cognitive improvement.
- PASS means these selected deterministic contracts pass on the tested source SHA. It does not mean hostile changes are fully detectable; mutation testing and capability A/B remain outstanding.
