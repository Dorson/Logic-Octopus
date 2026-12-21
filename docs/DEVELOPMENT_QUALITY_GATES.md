# Development, testing and merge quality gates

## Purpose

This document is the repository's canonical development and pull-request acceptance policy. It applies to human and AI-assisted changes. The aim is not to maximize the number of tests or workflow runs; it is to make each promotion decision traceable to evidence from the exact code being merged.

**A passing workflow is necessary evidence, not by itself a merge decision.** Read the test output and uploaded reports, confirm that the candidate actually exercises the intended behavior, and record any limitations.

## 1. Classify the change before implementation

Choose the highest applicable tier. If a PR spans multiple areas, use the highest tier.

| Tier | Change category | Minimum validation |
|---|---|---|
| **T0 — Documentation-only** | Markdown, comments, examples, diagrams, or other changes that cannot alter runtime, build, CI, or test behavior | Review links, paths, command names, examples, and consistency against the current repository. Run a markdown/link check when one exists. Explain why code tests are not applicable. |
| **T1 — Deterministic / infrastructure** | Pure helpers, bounded data structures, tests, build configuration, CI, test harnesses, or developer tooling | Focused regression tests plus the complete sequential deterministic quality gate. For a harness change, demonstrate that the test is valid against current main and the candidate; preserve the original failure evidence. |
| **T2 — Production behavior / UI / integration** | Runtime logic, browser UI, dashboards, data flow, persistence, networking, or user-facing behavior | T1 plus every relevant path-triggered real-browser/integration workflow. Test the production build, inspect actual UI/output, and verify no unexplained browser, console, request, or HTTP errors. |
| **T3 — Cognitive / high-impact / stochastic / performance** | Thought selection, motivation, reasoning, QA/evidence boundaries, memory semantics, autonomous actions, concurrency, durability, performance, or broad behavioral changes | T2 plus a pinned exact-base versus exact-candidate experiment. Use the same controlled workload, isolated fresh browser profiles, explicit outcome metrics and safety guardrails. For stochastic behavior, establish run-to-run noise with A/A or repeated baseline observations; use a five-minute autonomous observation by default when applicable. |

A T3 classification is not a claim that every change needs the same experiment. State the reason for the selected experiment and any justified non-applicability in the PR. For deliberate or accidental cognitive degradation, follow the dedicated [Cognitive regression and hostile-change defense](./COGNITIVE_REGRESSION_DEFENSE.md); it defines capability invariants, attack patterns, mutation testing, independent evaluation and the T3 review checklist.

## 2. Establish the contract before changing code

Before implementation, record:

- The observed problem and a reproducible example, including the current-main behavior.
- The intended behavior and explicit acceptance criteria.
- The relevant invariants, API/data contracts, state transitions, and side-effect boundaries.
- The likely failure modes: missing, malformed, ambiguous, stale, duplicate, untrusted, oversized, concurrent, interrupted, or partially persisted input/state, as applicable.
- The smallest useful test that fails on the defect and passes on the intended fix.
- The change tier, relevant workflows, and any A/B measurement plan.

Prefer one coherent production change per PR. A test-only or diagnostic PR must say so and must not be presented as a production improvement.

For the canonical stateful real-dialogue prompt pack, per-answer scoring rubric, edge-case scenario families, and step-by-step Q&A procedure, see [Dialogue and Q&A validation matrix](./QA_VALIDATION_MATRIX.md). For high-risk changes that might silently reduce cognitive capability, use the additional [Cognitive regression and hostile-change defense](./COGNITIVE_REGRESSION_DEFENSE.md).

## 3. Quality matrix

Use the rows that apply to the affected behavior. Mark non-applicable rows explicitly in the PR and explain why.

| Quality dimension | What to verify | Evidence expected |
|---|---|---|
| Functional correctness | Intended behavior, return values, state transitions, and regression scenario | Focused deterministic test and relevant integration result |
| Input and boundary robustness | Empty, missing, malformed, ambiguous, duplicate, adversarial, extreme-size, and stale inputs where relevant | Negative/boundary tests; fail-closed behavior where the contract requires it |
| Data integrity and lifecycle | Persistence acknowledgements, reload/restart, reset/clear, retries, cancellation, partial failure, and cache invalidation | Lifecycle/integration tests; real IndexedDB or other real storage test when applicable |
| Epistemic and provenance safety | Distinguish hypothesis, narrative, internal coherence, retrieved support, independent evidence, verification, and skip/defer states; preserve trusted provenance | Typed-contract tests and output/report checks. Never inflate verified or independently evidenced claims from internal signals |
| Cognitive output quality | Dialogue relevance and correctness, cognitive-feed meaning, action/proposal outcomes, and consistency between channels | Real application/browser run with fixed prompts or workload; retain representative outputs and count/report checks |
| UI and observability | Correct data sources, current values, zero/reset states, labels, denominators, rounding, and no stale or misleading metrics | Browser assertions against the rendered UI plus source-backed data checks |
| Performance and resource bounds | Complexity, scan/retention budgets, CPU, memory, queue growth, artifact/log growth, latency, and overflow behavior | Before/after measurement on the same dataset/workload; explicit budgets and boundedness assertions |
| Async and concurrency behavior | Ordering, duplicate execution, cancellation, timeout, lock contention, worker lifecycle, race conditions, and recovery | Deterministic lifecycle tests plus browser/soak experiment when the runtime path is affected |
| Security and privacy | Secret leakage, unsafe input, local-development server boundaries, permission checks, dependency changes, and data exposure | Security regression tests, configuration review, dependency/lockfile review; no credentials in browser bundles or committed reports |
| Build and deployment | Type checking, production bundling, source-branch Pages paths, service worker/PWA assets, and actual deployment | Pages contract audit, production build audit, and relevant deployment/browser smoke result |
| Experimental validity | Exact baseline/candidate identity, dependency parity, equivalent workload, instrumentation non-interference, repeatability, and honest interpretation | Report containing SHAs, workload, run order, counts/metrics, errors, dropped events, limitations, and acceptance verdict |

### Cognitive and live-output checks

When a change can affect the digital entity's behavior, do not stop at unit tests or dashboard numbers. Exercise the real production application and inspect:

1. Dialogue replies for the fixed test prompts: correctness, relevance, appropriate uncertainty, correction/abstention, and absence of fabricated evidence.
2. Cognitive feed events: provenance, event type, useful-work/evidence distinctions, duplicate or repetitive loops, and whether a skip/defer is being misreported as success.
3. UI dashboards: whether displayed metrics match the underlying runtime fields and the same sampled state.
4. Action proposals and outcomes: whether an action was merely proposed, deferred, attempted, or actually completed.
5. Runtime health: browser errors, request failures, stalls, unbounded queues/retention, storage errors, and telemetry overflow.

Do not infer a production improvement from a prettier dashboard, a larger internal-coherence score, more feed activity, or a single stochastic run. Report what was observed and what it does not establish. For T3 changes, compare a multidimensional capability profile, attempt representative cognitive fault mutations, and inspect the complete diff for metric/test weakening. A single composite 'intelligence' score is never sufficient; see [Cognitive regression defense](./COGNITIVE_REGRESSION_DEFENSE.md).

## 4. Standard deterministic gate

Use Node.js 22, matching the current CI workflow. From a clean checkout:

```bash
npm ci
npm run test:unit
npm run test:logic-benchmarks
npm run audit:pages
npm run lint
npm run build
```

The current sequential PR workflow runs these checks in this order. The build script also runs the Vite distribution audit. Run the focused regression test first while developing, then run the full gate before requesting merge. Do not replace a failed test with a weaker assertion merely to obtain a green result.

For test-only or workflow-only changes, run the tests and workflows that exercise the changed harness itself. Confirm path filters include the production source and test files whose behavior the workflow is intended to protect.

## 5. Browser and A/B evidence rules

For T2/T3 changes:

- Test the built production bundle in Chromium, not only a development server, when the workflow or feature is a production-browser path.
- Use immutable baseline and candidate commit SHAs. The candidate must be the exact PR head being reviewed.
- Use equivalent dependencies and configuration. Record any intentional differences.
- Use the same prompts, data, actions, time budget, and observation windows for both arms. Use fresh isolated browser profiles/storage to prevent cross-contamination.
- For stochastic runs, report natural variation. Use A/A or repeated baseline runs when a difference could be explained by run-to-run noise. Do not demand identical counts from autonomous runs unless the test is deliberately deterministic.
- Instrumentation must observe the real call path without calling production methods twice, changing candidate state, mutating ranking, or otherwise changing the behavior under test.
- Define primary outcome metrics and guardrails before the run. Include browser/console/request/HTTP errors, event loss/overflow, storage errors, resource limits, and user-visible output integrity where relevant.
- Preserve the JSON/log artifacts and inspect them. A successful process exit does not prove that the correct code was tested or that the report supports the claim.
- If the baseline is expected to fail, pin the historical commit that actually contains the defect and label it as a negative control. Never expect current main to reproduce a defect that has already been fixed.

A/B conclusions must separate **functional correctness**, **performance**, **behavioral quality**, and **epistemic safety**. A win in one dimension does not excuse a regression in another.

## 6. Failure handling and merge blockers

Every failed, skipped, cancelled, timed-out, or missing check must be classified before merge:

1. **Candidate defect:** the candidate violates the contract. Fix it and rerun the same gate.
2. **Harness/fixture defect:** the test does not validly measure the contract. Preserve the failing run, demonstrate the invalid assumption with an independent oracle or a base/candidate comparison, correct the harness, and rerun it. Do not weaken or skip the guardrail.
3. **Infrastructure failure:** runner, browser, network, or workflow execution failed. Preserve logs, add/repair bounded timeouts or diagnostics, then rerun the affected check.
4. **Superseded run:** the tested commit is no longer the PR head. Treat it as obsolete and validate the latest head; it is not evidence for the current candidate.
5. **Expected negative control:** a deliberately failing, explicitly pinned historical baseline. Keep its failure separate from candidate status.

**Default merge rule:** no merge with a candidate failure, unexplained red check, cancelled or missing relevant validation, stale-head result, or uninspected required report.

A harness/infrastructure failure is not automatically a product defect, but it is still an unresolved merge gate. Prefer fixing and rerunning it before merge. Only an exceptional, time-sensitive merge may use a waiver, and then the PR must state the exact failed check, evidence that the candidate is not responsible, residual risk, linked follow-up issue, and explicit maintainer sign-off. A waiver must never be used for a candidate correctness, safety, security, or data-integrity failure.

Do not treat “green overall” as permission to ignore a failed sub-job or artifact assertion. Do not treat “not run” as “passed.”

## 7. Pull-request review and merge checklist

Before marking a PR ready:

- [ ] The PR describes one coherent change, its risk tier, and its acceptance criteria.
- [ ] Current-main behavior was examined; the regression is reproduced or the test-only rationale is clear.
- [ ] Relevant positive, negative, boundary, lifecycle, and security tests were added or updated.
- [ ] Focused tests pass, followed by the complete sequential deterministic gate for code/test/infrastructure changes.
- [ ] Every path-triggered browser/integration workflow relevant to the changed files completed successfully.
- [ ] T2/T3 reports exercise the exact candidate build and were manually inspected.
- [ ] A/B experiments, when required, use pinned SHAs, equivalent workloads, isolated profiles, and appropriate A/A/noise controls.
- [ ] Every failed/skipped/cancelled check is classified; there are no unexplained failures.
- [ ] No secrets, generated test debris, unrelated refactors, or unnecessary artifacts were added.
- [ ] The PR body links evidence artifacts and follow-up issues and does not overstate what the tests prove.
- [ ] The final CI result corresponds to the latest PR head SHA; review comments are resolved or explicitly dispositioned.
- [ ] Merge is a deliberate decision. Do not rely on an assumption that all checks are required by branch protection.

The PR template in `.github/PULL_REQUEST_TEMPLATE.md` is the working checklist. It should be completed for every PR; T0/T1/T2/T3 determine which evidence rows apply.

## 8. Post-merge quality control

For production-code or workflow changes:

1. Record the merged commit SHA and verify the merged tree contains the exact tested candidate changes. For squash merges, compare tree content rather than expecting the commit SHA to equal the PR head SHA.
2. Inspect workflow runs for the exact merge commit. Confirm that the relevant checks ran on that commit, not only on an older PR head.
3. For deployed application changes, verify the Pages deployment and production-browser audit correspond to the merge commit. Run a production smoke/live-output check when the change affects user-visible or cognitive behavior.
4. If a relevant post-merge check fails, stop promoting further changes in that area until the failure is classified. Fix forward or revert; do not silently accept the regression.
5. Record the post-merge outcome on the PR/issue, close completed investigation issues, and only then clean up obsolete experiment branches. Preserve useful reference experiments and reports.

Documentation-only changes may use a proportionate post-merge link/path check rather than a production browser run.

## 9. Evidence record for each PR

The PR description should make it possible to answer, without reconstructing the conversation:

- What was wrong, and what should happen?
- Which tier and quality dimensions apply?
- What exact base and candidate SHAs were tested?
- Which commands, workflows, browser prompts, and experiments ran?
- What passed, failed, was skipped, or was not applicable?
- Where are the reports/logs, and what did inspection show?
- What changed between the tested candidate and the merged tree?
- What post-merge checks passed, and what remains open?

This is an evidence-based promotion process, not a claim that any finite test suite proves universal correctness, intelligence, or liveness.
