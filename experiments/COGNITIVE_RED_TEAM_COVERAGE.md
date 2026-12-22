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
2. **Mutation coverage is targeted, not exhaustive:** Phase 2 now includes seven isolated smoke/integration mutations. They demonstrate that selected guards detect those exact injected faults; they do not establish that the full suite kills every possible provenance, memory, selector, action, epistemic or boundedness regression. Continue adding focused mutants only where an independent invariant and executable oracle exist.
3. **Capability comparison coverage is bounded:** Phase 3 provides a multidimensional profile and a manual-only repeated-run workflow. Its first six-session run completed but was `INCONCLUSIVE` because the baseline and candidate were permanently assigned to different preview ports. The follow-up twelve-session run completed on an isolated branch with six matched pairs and counterbalanced ports. All 12 reports passed their individual browser/dialogue/quality gates; the comparator returned `PASS`, with zero material regressions, zero inconclusive metrics, and all five paired metrics classified `NO_CLEAR_CHANGE`. This validates the balanced harness and finds no measured regression within this workload; it does not demonstrate a cognitive improvement.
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

## Phase 3 — repeated-run capability profile comparator

The report-level comparator is now implemented in:

- `experiments/cognitive_capability_profile.mjs`: pure profile extraction and comparison functions.
- `experiments/compare_cognitive_capability_profile.mjs`: command-line report loader and JSON output writer.
- `experiments/cognitive_capability_profile.test.mjs`: synthetic contract tests for input validation, hard gates, noise envelopes, regression classification, and non-composite reporting.

### Source identity and trial metadata

`experiments/live_cognitive_output_test.mjs` now records:

- `sourceSha`: `COGNITIVE_SOURCE_SHA` (or GitHub's `GITHUB_SHA` as a fallback);
- `trialId`: `COGNITIVE_TRIAL_ID`.
- `promptSetVersion` and `promptSetSha256`: the canonical `logic-octopus-dialogue-qna-v1` prompt-pack identity. The runner verifies the hash before launching Chromium.

The existing [episodic archive / reflection A-B workflow](../.github/workflows/episodic-archive-durability.yml) supplies the exact base SHA and PR head SHA to the respective baseline and candidate runs, with the same trial identity. `compare_reflection_gate_ab.mjs` checks the report identities against those exact checkout SHAs and checks that the trial IDs match.

### Capability dimensions

The profile keeps dimensions separate:

- **Task fidelity:** submitted turns and rendered-reply rate.
- **Epistemic calibration:** unsupported verified claims, independent evidence, and unknown-claim calibration.
- **Memory integrity:** correction, retraction, typed-location and measurement-unit contract outcomes, plus final memory-answer summaries.
- **Selection and goal relevance:** selected best-candidate rate, mean selected rank, admitted-goal context similarity, low-resonance admissions, and gap-scan counts. These are explicitly labelled proxies.
- **Action observations:** action outcomes and executed-action counters; action counts are descriptive, not assumed to be task success.
- **Cognitive flow:** thought-chain rate, QA disposition counts, feed event counts and dropped-event counts.
- **Runtime health:** boot time, graph-node growth, browser errors and telemetry overflow.

No single aggregate intelligence score is calculated. Hard invariants are checked independently and cannot be offset by improvements in throughput, activity or a proxy metric.

### A/A noise and A/B interpretation

The report comparator accepts at least **three repeated baseline runs and three candidate runs**. The standard Actions workflow runs six baseline and six candidate reports (six matched pairs) to increase precision. Every report must:
- identify the exact expected source SHA and a non-empty trial ID; record and match Node version, OS/architecture, Chromium version, and the exact build dependency-lock SHA-256;
- use the pinned canonical 13-turn prompt pack version and SHA-256, with the hash recomputed from each report's prompt payload;
- complete the same observation window of at least five minutes;
- be promotion-eligible, have all quality checks pass, have a settled boot promise and finite boot-time measurement, and contain complete browser diagnostics with no browser errors or telemetry overflow;
- have exactly one QA disposition per completed thought chain, QA assessment/skip arrays matching their recorded counts, all six named overflow counters present and zero, and no verified claim without independent evidence.

Baseline repeats estimate an empirical A/A noise envelope for each metric. Baseline/candidate values are paired by their stable `trialId` (not by array/file order), and candidate-minus-baseline paired differences are summarized with a 95% confidence interval. A metric is labelled `IMPROVEMENT`, `REGRESSION`, `NO_CLEAR_CHANGE`, `NO_MATERIAL_REGRESSION`, `INCONCLUSIVE`, or `NOT_MEASURED`. Missing values are never coerced to zero.

Overall output is:
- **PASS:** hard invariants hold, selector/relevance coverage is present, and no paired metric is inconclusive or regresses beyond the baseline A/A noise envelope.
- **FAIL:** identity/workload/hard-invariant validation fails, or a measured metric regresses beyond the A/A noise envelope.
- **INCONCLUSIVE:** any measured confidence interval still permits material degradation, no selector/relevance metric is measured, or too few matched runs are supplied; more evidence is needed.

PASS means no measured material regression was detected within the tested workload and the evidence-coverage gate was met. It does not prove that the candidate is generally more intelligent or that an unmeasured capability improved. A `NO_CLEAR_CHANGE` classification is not an improvement claim.

### Running the repeated-run comparator

Produce at least three baseline and three candidate reports from the exact production builds for the general comparator. The standard workflow produces six matched pairs (twelve reports), each with a fresh Chromium context, matching `COGNITIVE_TRIAL_ID`, exact `COGNITIVE_SOURCE_SHA`, and a 300,000 ms observation window. Keep dependencies, browser version, prompt pack, settings and resource limits equivalent. Counterbalance baseline/candidate preview ports and alternate arm order so neither build is permanently assigned to one origin/port.

Then run from the repository root:

```bash
BASELINE_SHA=<exact-base-commit> \
CANDIDATE_SHA=<exact-candidate-commit> \
COGNITIVE_BASELINE_REPORTS='["artifacts/base-1.json","artifacts/base-2.json","artifacts/base-3.json"]' \
COGNITIVE_CANDIDATE_REPORTS='["artifacts/candidate-1.json","artifacts/candidate-2.json","artifacts/candidate-3.json"]' \
COGNITIVE_CAPABILITY_PROFILE_OUT=artifacts/cognitive-capability/profile.json \
node experiments/compare_cognitive_capability_profile.mjs
```

The general repeated-run comparator is a manual-only report-analysis tool. The default-branch workflow `.github/workflows/cognitive-capability-profile.yml` is manual-only. It orchestrates twelve real production-build browser observations (six baseline and six candidate), six matching trial IDs, alternating arm order, and counterbalanced preview ports; it is intentionally excluded from ordinary PR and push triggers. It must be executed from a dedicated temporary `test/` branch, never from `main`. The completed balanced run on 2026-12-22 validated all 12 individual reports and returned `PASS`; all five paired metrics were `NO_CLEAR_CHANGE`, with zero material regressions. The initial six-run fixed-port comparison remains retained as `INCONCLUSIVE`, not as a product failure. A historical pre-feature revision is identified in the repository history: `271858c9e8c6006aac58a83a605f20d5c387d32d`. I checked its source: it has neither the reflection-admission module/import nor the typed narrative-QA skip path. The reflection-gate change was introduced at `fd161d6e6e97f456280e344770f742b3a065705a`; narrative-summary skipping was introduced later at `a418c6b1ec1d6bf8fbfb4f344ffdd0db0c1d08e0`. After this Phase 3 tooling PR is merged, `271858c9e8c6006aac58a83a605f20d5c387d32d` is a usable baseline for a combined historical before/after check against the then-current main. That spans multiple intervening changes, so it is regression evidence, not an isolated causal measurement of either feature. The candidate should be a post-Phase-3 revision so its browser runner writes the required report identity metadata.

The PR-triggered durable-memory workflow runs the real Dialogue test and read-only feed audit, stamping the PR head SHA, a unique trial ID, and the repository dependency-lock SHA into the Dialogue report. The capability profile validates the six overflow channels (`sysLog`, `dialogue`, `metrics`, `actionCounters`, `qaAssessments`, `qaSkippedSummaries`) and checks that QA event arrays agree with their counters. Its historical two-arm reflection feature comparison is manual-dispatch only; ordinary tooling/evaluation PRs do not run it.

The manual reflection comparison requires explicit `baseline_sha` and `candidate_sha` inputs, rejects identical revisions, and verifies report source identities, trial IDs, Node/OS/Chromium identity, and arm-specific dependency-lock hashes. Importantly, current `main` already contains both narrative-summary skipping and reflection admission. Therefore, a valid historical feature comparison must choose a baseline revision from before the relevant feature and a candidate revision from after it; current `main` must not be labelled as a legacy baseline. The failed PR #146 baseline run exposed this stale assumption: its exact base SHA emitted 84 typed narrative skips and zero legacy QA assessments, while the workflow still expected 84 legacy assessments. The failure was a stale experiment configuration, not a product-code regression. The general repeated-run comparator rejects environment or lockfile mismatches rather than attributing them to cognition. The Phase 3B workflow requires explicit full baseline and candidate commit SHAs, checks that the SHAs differ and that the package-lock hashes match, and accepts explicit narrative-QA/reflection-gate mode flags for each arm. It uses Node.js 22, one shared Chromium installation, isolated baseline/candidate production previews, a fresh Playwright browser context per observation, and 300,000 ms observation windows. Its six reports and comparison are uploaded even when a run fails. The workflow definition and orchestration are covered by a deterministic unit contract; the real twelve-session counterbalanced execution has now validated the orchestration. Preserve the artifact and compare future profile results to this known-good harness run.

## Phase 1 acceptance and interpretation

- Every fixture is executed against the production helper or module named by its domain.
- Expected outputs are stored in the fixture corpus, not derived from candidate results at runtime.
- The pack checks that execution classification leaves goal progress and factual truth `UNASSESSED`; a tool return is not proof of goal completion or factual truth.
- This is a T1 test-infrastructure baseline. It does not modify production cognition, wire prototype action classification into the live runtime, or claim a measurable cognitive improvement.
- PASS means these selected deterministic contracts pass on the tested source SHA. It does not mean hostile changes are fully detectable. The later mutation and capability-profile phases add selected defenses, but mutation coverage is not exhaustive. The twelve-session counterbalanced A/A + A/B orchestration has completed once successfully; future use still requires exact SHAs, equivalent workloads and full artifact inspection.

The canonical prompt pack is pinned as `logic-octopus-dialogue-qna-v1` with SHA-256 `54b4fa3ec0e43f8869f737197fd9223b835de52171d5501909aa91856a137948`. The runner refuses to start if the source prompt array drifts, and the comparator recomputes the hash from each report payload. A deliberate prompt-pack revision therefore requires an explicit version/hash update and review.
