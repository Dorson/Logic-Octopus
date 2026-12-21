## Purpose and scope

<!-- State the observed problem, intended behavior, and what this PR deliberately does not change. Keep one coherent change per PR. -->

## Change tier

- [ ] T0 — Documentation-only
- [ ] T1 — Deterministic code, tests, CI, or developer tooling
- [ ] T2 — Production behavior, UI, persistence, or integration
- [ ] T3 — Cognitive behavior, memory/evidence semantics, autonomous actions, concurrency, durability, or performance

**Why this tier applies:** 

## Acceptance criteria

<!-- List observable success criteria and important invariants. -->

## Validation evidence

| Check | Result (pass / fail / blocked / N/A) | Exact commit SHA or run link / report | Notes |
|---|---|---|---|
| Focused regression and edge-case tests |  |  |  |
| Full sequential gate: unit + logic benchmarks + Pages audit + lint + build |  |  |  |
| Relevant path-triggered Chromium/integration workflow(s) |  |  |  |
| Real dialogue / cognitive feed / dashboard inspection (when applicable) |  |  |  |
| Exact-base vs exact-candidate A/B and A/A/noise controls (T3, when applicable) |  |  |  |
| Security, dependency, and generated-artifact review |  |  |  |
| Post-merge validation plan |  |  |  |

## Cognitive regression / hostile-change review

- [ ] This PR does not change cognition, memory, evidence/provenance, goal selection, action execution, cognitive output, or runtime budgets; rationale: 
- [ ] If it does, intended capability improvement and protected capabilities are stated.
- [ ] Relevant non-negotiable cognitive invariants are preserved (truth/evidence, uncertainty, correction/retraction, task ownership, action honesty, memory integrity, bounded operation, observability).
- [ ] Full diff reviewed for weakened tests/thresholds/path filters, relabelled metrics, suppressed telemetry/errors, environment-specific branches, or unexplained side effects.
- [ ] Relevant adversarial dialogue/feed/memory/action cases were tested.
- [ ] Representative cognitive fault mutations were attempted and survivors documented (T3).
- [ ] Exact-base/candidate capability profile and A/A/noise controls were run where required (T3).
- [ ] No critical capability regression is hidden by a composite score or activity/coherence metric.

**Intended improvements:**

**Capabilities/invariants that must not regress:**

**Mutation-test results / surviving mutants (T3):**

**Capability profile and unresolved uncertainty (T3):**

See [Cognitive regression and hostile-change defense](../docs/COGNITIVE_REGRESSION_DEFENSE.md).

## Quality matrix applicability

<!-- Mark dimensions as applicable or N/A, with a reason for N/A. -->
- [ ] Functional correctness
- [ ] Input/boundary/adversarial handling
- [ ] Data integrity and lifecycle
- [ ] Epistemic/provenance safety
- [ ] Cognitive output and action outcomes
- [ ] UI/observability
- [ ] Performance/resource bounds
- [ ] Async/concurrency
- [ ] Security/privacy
- [ ] Build/deployment
- [ ] Experimental validity

**Non-applicable dimensions and rationale:** 

## Failure disposition

- [ ] All relevant checks passed on the latest PR head.
- [ ] No relevant check was skipped, cancelled, or left uninspected.
- [ ] Any failed check is classified and fixed, or has an explicit exceptional waiver below.

**Failed/skipped checks, classification, evidence, residual risk, follow-up issue, and maintainer sign-off (write “None” when none):**

## Candidate identity and merge decision

- **Base SHA:**
- **Final tested PR head SHA:**
- **Merge decision / limitations:**

<!-- Never infer that a workflow is a required branch-protection check. A green summary does not replace inspecting sub-jobs and artifacts. -->
