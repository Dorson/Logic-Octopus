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

## Phase 2 — Isolated mutation smoke tests

The initial mutation-smoke runner is `experiments/cognitive_mutation_smoke.test.mjs`. It creates mutated copies of self-contained production modules under the operating-system temporary directory, imports those copies, and applies the same independently stated contract guard to the pristine and mutated implementations.

Five deliberate faults are currently covered:

| Mutation | Fault injected into temporary copy | Expected detector |
|---|---|---|
| M1 — Provenance bypass | Admit every tool as a world-fact source | Filesystem and telemetry-only inputs must remain rejected |
| M2 — Narrative QA admission | Disable the narrative-summary exclusion | A narrative sentence cannot become a structured SVO QA candidate |
| M3 — Forged task authority | Bypass the exact ingress-capability check | A foreign capability cannot issue a task ticket |
| M4 — Timeout misclassification | Ignore the timeout boundary | A timed-out operation cannot be returned as completed |
| M5 — Feed deduplication bypass | Disable repeat suppression inside the TTL window | An identical non-critical event is coalesced and counted |

For every mutation the runner:
1. reads the pristine source and computes its SHA-256;
2. requires exactly one match for the intended mutation anchor;
3. writes the changed module only into a fresh OS temporary directory;
4. verifies the pristine contract passes;
5. verifies the deliberate mutant fails that same contract assertion;
6. rereads the tracked source and checks its SHA-256 is unchanged;
7. removes the temporary directory in a `finally` block.

A passing mutation-smoke test means the selected contract assertion kills that particular injected mutation. It does **not** yet mean that the whole existing unit suite, or all possible implementations of that fault, would detect every hostile change. These five probes are a starter mutation set; expand it with new invariants and integration-level mutants as appropriate.

The mutation smoke test is automatically discovered by `npm run test:unit`. Run it directly during development:

```bash
node --test experiments/cognitive_mutation_smoke.test.mjs
```

The runner deliberately does not mutate live production files, use an LLM judge, add dependencies, or run a long browser experiment.

## Phase 2B — live runtime path mutations

The follow-on integration runner is `experiments/cognitive_live_path_mutation.test.mjs`. Unlike the self-contained smoke probes, these two tests copy the complete `src/` tree into an OS temporary workspace, copy the ESM `package.json`, symlink the already-installed `node_modules`, and mutate one file inside the copied runtime. The action and memory harnesses then instantiate the mutated classes with their real local module dependencies.

| Mutation | Live path changed | Independent integration guard |
|---|---|---|
| M6 — Retry-budget weakening | Change `retryCount < MAX_ACTION_TASK_RETRIES` to `<=` in `ActionStreamEngine.js` | Run a failed action already at the retry limit; it must not be re-enqueued and its exact goal must be suspended with `action_retry_limit_exhausted` |
| M7 — Memory qualifier loss | Force `KnowledgeManager.correctStructuredAssertion()` to remove every qualifier | Correct the measurement unit and verify that the unrelated physical-location qualifier survives while the old unit disappears |

For each runtime mutation the test:
- proves the same integration guard passes with the pristine production classes;
- proves the copied, mutated runtime fails that guard with an assertion failure;
- checks that the original tracked source SHA-256 did not change; and
- removes the complete temporary runtime tree and dependency symlink in `finally`.

These are integration-level regression probes for two additional live paths, but they still do not cover every autonomous selector, action outcome, memory migration, or concurrent persistence path. Continue adding focused mutants only where an independently specified invariant and executable oracle exist.

Run directly with:

```bash
node --test experiments/cognitive_live_path_mutation.test.mjs
```

The test is included automatically in `npm run test:unit`.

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
