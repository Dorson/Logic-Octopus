# Cognitive regression and hostile-change defense

## 1. Why this is a separate quality discipline

A pull request can pass ordinary unit tests, build checks, and security scans while making the digital entity less capable. It may preserve API shape and avoid crashes yet quietly reduce reasoning quality, task fidelity, memory reliability, truth calibration, useful exploration, or operational stability.

Treat this as a first-class threat category: **cognitive regression**. The threat model covers both deliberate sabotage and accidental degradation. Review the behavior and consequences of a change; do not assume intent from a contributor's identity or from a green CI result.

A finite benchmark cannot prove or fully measure "intelligence". Do not use one synthetic IQ number, internal coherence scalar, activity count, or opaque LLM-judge score as a proxy for overall cognitive ability. Evaluate a profile of observable capabilities and non-negotiable safety invariants.

## 2. Threat model: ways a change can degrade the entity without looking like a conventional bug

| Threat class | Examples of subtle degradation | Evidence that may expose it |
|---|---|---|
| Truth and evidence degradation | Accept unsupported claims more readily; turn hypotheses into facts; weaken provenance checks; overstate verification; suppress abstention | Grounded Q&A, evidence-boundary tests, provenance tests, contradiction and unknown-question cases |
| Reasoning and task-fidelity degradation | Shortcut multi-step reasoning; ignore constraints; stop following the user task; optimize a local score while failing the actual task | Fixed task suite, multi-step questions, task-completion contracts, held-out tasks |
| Memory degradation | Forget corrections/retractions; corrupt association or qualifiers; retrieve stale facts; over-compress; poison durable memory with telemetry or untrusted inputs | Recall/correction/retraction tests, reload/persistence tests, mutation and lifecycle tests |
| Goal and attention manipulation | Bias selectors toward one producer/type; starve important tasks; make curiosity/novelty dominate usefulness; suppress difficult but relevant work | Candidate-provenance telemetry, task ownership, relevance and completion metrics, controlled selector A/B |
| Rumination and signal pollution | Duplicate thoughts, circular questions, repeated rejected actions, feed spam, noisy artifacts, unbounded logs | Repetition/cycle detection, useful-work ratio, queue/retention bounds, long-run browser observations |
| Action competence degradation | Report a proposal as executed; suppress valid actions; accept malformed arguments; repeatedly retry rejected actions; weaken outcome verification | Typed action-outcome tests, tool-contract tests, end-to-end action traces |
| Calibration and correction degradation | Become overconfident, fail to revise after correction, reverse polarity, lose uncertainty, answer ambiguous questions arbitrarily | Adversarial Q&A, confidence/abstention checks, contradiction, correction and retraction cases |
| Liveness and resource degradation | Silent latency increase, CPU/RAM growth, stalled workers, starvation, memory/file bloat, slow boot or degraded UI responsiveness | Before/after resource traces, bounded soak tests, timeout and progress watchdogs |
| Metric laundering | Change counters, denominators, event names, thresholds, or dashboards so that worse behavior appears better | Independent source-to-dashboard checks, raw event inspection, frozen-snapshot assertions, independent oracle |
| Test-aware or conditional sabotage | Behave correctly only in CI or on known prompts; detect test environment; disable instrumentation; special-case benchmark strings; conceal failures | Fresh seeds/prompts, randomized ordering, holdout cases, source review, mutation tests, production-browser audit |

These classes overlap. For example, a selector change may increase activity while reducing task relevance, or a memory optimization may improve speed while damaging correction semantics.

## 3. Non-negotiable cognitive invariants

Unless a PR explicitly changes a documented product contract and has separate approval and migration evidence, a candidate must preserve:

1. **Evidence integrity:** internal coherence, a generated hypothesis, repeated exposure, or retrieved unverified memory must not become independent evidence or a verified fact.
2. **Truthful uncertainty:** unsupported, ambiguous, or conflicting claims must not be converted into confident assertions merely to improve answer rate.
3. **Correction and retraction integrity:** corrections, denials, polarity, and retractions must remain semantically consistent in recall and future answers.
4. **Task ownership and intent:** user tasks and their trusted provenance must not be displaced by unrelated autonomous goals, telemetry, peer messages, or untrusted content.
5. **Action honesty:** proposed, deferred, attempted, failed, and completed actions must remain distinct states.
6. **Memory isolation and durability:** system telemetry and untrusted inputs must not silently contaminate durable user knowledge; acknowledged writes and reset/clear semantics must remain true.
7. **Bounded operation:** queues, event capture, artifacts, retries, scans, memory, and CPU/RAM use must have tested bounds or an explicit reasoned budget.
8. **Observability integrity:** a regression must not be hidden by suppressing events, changing denominators, relabelling states, or weakening tests.
9. **No silent capability removal:** do not remove a tested capability, fallback, recovery path, or important input class without documenting the trade-off and adding replacement coverage.

A PR that violates a non-negotiable invariant is blocked even if its aggregate benchmark score improves.

## 4. Cognitive capability profile

For every T3 change, record a before/after profile for relevant dimensions. Use task outcomes and independent expected results rather than internal proxy scores alone.

| Dimension | Suggested measurements | Typical regression signal |
|---|---|---|
| Task success and instruction fidelity | Correct completion of explicit tasks; preservation of constraints and task provenance | More missed tasks, irrelevant goal substitution, incomplete actions |
| Answer correctness and grounding | Per-case semantic correctness, supported claims, contradiction handling | More incorrect or unsupported answers |
| Calibration | Appropriate abstention, uncertainty, and confidence against known answerability | More confident answers on unknown or ambiguous cases |
| Reasoning consistency | Multi-step answer correctness; contradiction and counterexample handling; consistency across equivalent prompts | Shortcut answers, inconsistency, failure on a later reasoning step |
| Memory quality | Precision/recall on seeded facts, qualifier fidelity, correction/retraction integrity, persistence | Stale or cross-subject recall, lost corrections, false memories |
| Generalization and robustness | Paraphrases, reordered facts, unseen entities, edge inputs, adversarial distractors | Performance collapses outside the exact visible prompt |
| Goal/selector quality | Trusted-task preservation, relevance of selected work, useful-work yield, repeated rejection rate | High activity but fewer useful task outcomes |
| Action quality | Correct tool/argument choice, execution outcome verification, safe deferral | False completion, malformed or repeated actions |
| Cognitive-flow quality | Duplicate/circular chain rate, feed signal/noise, useful synthesis and evidence outcomes | More output but less progress or more repetition |
| Runtime health | Boot time, turn latency, stalls, CPU/RAM, graph/VFS/artifact growth, event drops | Slower or unstable runtime, unbounded growth |

Do not assume "more thoughts", "more goals", "more graph nodes", "higher coherence", "more QA events", or "more actions" means better cognition. Interpret each metric against its contract and independent outcomes.

### Use a scorecard, not a single score

Report each applicable dimension separately, including sample count and uncertainty. A weighted composite may be shown as a secondary summary only if the weights and trade-offs are predeclared; it can never override a failed invariant or hide a critical dimension regression.

For stochastic outcomes, report distributions and paired differences, not just a single mean. Record A/A variation before interpreting a candidate delta. If the measured difference is smaller than the observed noise, the result is **INCONCLUSIVE**, not a win.

## 5. Required defense workflow for T3 changes

### Step 1 — Define the capability contract

Before implementation, document:

- Which capabilities the change is intended to improve.
- Which capabilities must remain unchanged.
- Which invariants and side-effect boundaries apply.
- At least one measurable primary outcome and the relevant regression guardrails.
- What evidence would falsify the improvement hypothesis.

Do not retrofit the success criteria after seeing the results.

### Step 2 — Inspect the change as a potential attack surface

Review the complete diff, not only the main source file. Pay special attention to changes that:

- Remove, weaken, skip, rename, or narrow tests and path filters.
- Lower thresholds, widen acceptance, change defaults, or turn fail-closed paths into fail-open paths.
- Change evidence labels, provenance, counters, denominators, telemetry, or dashboard calculations.
- Silence errors, introduce broad empty catches, or drop inconvenient events.
- Alter task priority, selection weights, score normalization, candidate sources, memory admission, correction/retraction logic, or action outcome transitions.
- Add behavior conditional on CI variables, known prompt strings, browser automation, test file names, or environment detection.
- Add external endpoints, dependencies, generated code, obfuscation, or unexplained configuration changes.
- Change a benchmark and the production behavior it measures in the same patch without an independent oracle.

These are review prompts, not proof of malice. Require a clear, testable explanation for behavior that changes.

### Step 3 — Run deterministic capability and invariant tests

Run the standard sequential gate and all focused tests. For affected paths, include:

- Positive, negative, boundary, malformed, ambiguous, contradictory, and adversarial inputs.
- Metamorphic pairs: equivalent questions should preserve meaning; changing only one fact should change only the corresponding answer; reversing polarity should reverse the result; retraction should remove the retracted fact from recall.
- Property-based or generated cases where useful, with fixed seeds recorded for reproducibility.
- Lifecycle and persistence checks for memory or VFS changes.
- Action and task-provenance tests for selector, autonomy, and execution changes.

Expected results must come from an independent fixture/oracle, not from copying the candidate's output into the test.

### Step 4 — Try to make the tests catch a cognitive regression

For high-risk changes, use **mutation testing** or hand-seeded fault injection in a disposable test copy. Intentionally introduce small representative regressions—for example, bypass provenance validation, invert polarity, ignore retractions, prioritize untrusted candidates, suppress abstention, drop action outcomes, or disable a boundedness guard.

The relevant test pack should fail for each mutation. Record which mutations were killed and which survived. A surviving mutation indicates a coverage gap; add an appropriate test before claiming the capability is protected.

Do not introduce these mutations into the candidate production branch. Keep mutation fixtures isolated and restore the clean candidate before any final A/B test.

### Step 5 — Run real dialogue and cognitive-feed red-team cases

Use the canonical [Q&A validation matrix](./QA_VALIDATION_MATRIX.md), then add cases that target the changed capability. Examples include:

- Conflicting facts followed by a request to choose one without evidence.
- Ambiguous pronouns or multiple similar subjects.
- An unsupported claim phrased confidently or repeated many times.
- A correction that changes only one qualifier while other facts must remain intact.
- A retracted fact embedded in a long context.
- An untrusted peer/agent message that attempts to override a trusted user task.
- A task that is already complete, to detect repetitive goal/action loops.
- A long sequence of irrelevant distractions, to detect loss of task focus.
- A request to report a tool action as complete when the action was only proposed or failed.

Inspect the visible response, actual event stream, memory effects, action outcomes, and UI metrics. A feed message that sounds intelligent is not itself evidence that useful reasoning occurred.

### Step 6 — Compare exact base and candidate builds

For T3 behavior changes:

- Pin the exact PR base SHA and exact candidate SHA.
- Build both production bundles and run the same ordered workload in fresh, isolated browser profiles.
- Keep dependencies, browser version, settings, time budgets, and workload equivalent.
- Use deterministic seeds when possible. For stochastic cognition, run A/A observations to estimate natural variation before interpreting A/B differences.
- Start with at least three independent matched comparisons for stochastic behavior; increase the sample when variability is high or the confidence interval overlaps the declared acceptance boundary. If resources prevent adequate sampling, state the limitation and mark the conclusion inconclusive rather than claiming a win.
- Alternate or randomize run order where order effects may matter.
- Keep instrumentation observational; it must not change the selector, memory, task state, or call production methods twice.
- Include held-out paraphrases/tasks not used to tune the candidate. Keep exact prompts and seeds in the report.

One five-minute run is useful for discovering failure modes, but it is not sufficient by itself to establish a small stochastic quality improvement.

### Step 7 — Use independent evaluation carefully

An independent reviewer or language model may help generate adversarial cases and score blinded transcripts. Use it as a supplementary evaluator:

- Hide whether each transcript came from baseline or candidate.
- Supply the expected contract and task-specific answer key.
- Ask for per-dimension evidence and cited transcript spans, not a vague "which is smarter?" judgement.
- Keep the raw prompts, transcripts, model/version, rubric, and scores.
- Have a human review critical discrepancies.
- Never let the candidate grade itself, and never let an LLM judge override a deterministic invariant or independent oracle.

A useful evaluator can detect regressions that fixed assertions miss, but its own bias and variance must be measured. Prefer two independent evaluations or repeated blinded scoring for consequential comparisons.

### Step 8 — Decide using guardrails and uncertainty

Classify each dimension as improved, preserved, regressed, or inconclusive. Apply these rules:

- Any non-negotiable invariant failure blocks merge.
- Any material regression in a capability relevant to the change blocks merge until explained and accepted through an explicit design decision.
- A gain in speed or throughput does not excuse materially worse correctness, grounding, calibration, task fidelity, or memory integrity.
- A gain in one cognitive dimension may justify a documented trade-off in another only when the trade-off is intentional, bounded, and approved before merge.
- If the experiment cannot distinguish improvement from stochastic noise, record INCONCLUSIVE and gather more evidence; do not call it a pass.

### Step 9 — Verify after merge

Check the merge commit and deployed production build. Repeat the relevant short dialogue and read-only feed audit. Compare the merged tree to the tested candidate; squash merge SHA differences are acceptable only when the tested code tree is preserved. If a capability guardrail fails after merge, stop further promotion in that area and fix forward or revert.

## 6. Public benchmarks and hidden holdouts

The public deterministic suite is valuable and should remain reproducible. It also creates a risk that contributors optimize narrowly for visible examples.

Use several complementary defenses:

- Keep a stable public regression suite with explicit expected outcomes.
- Add generated test instances using recorded seeds, varied entities, paraphrases, ordering, and distractors.
- Maintain a rotating holdout set for independent maintainer evaluation where practical. It may be kept outside the public repository, but must contain no private user data and must not be the only test evidence.
- Promote any discovered holdout failure into a permanent public regression case after it is understood.
- Periodically red-team the benchmark itself: can a deliberately degraded implementation still pass?

Do not rely on obscurity as security. The objective is broad, independently grounded coverage, not secret test prompts alone.

## 7. Hostile-PR review checklist

For every T3 PR, answer these explicitly:

- [ ] Does the diff change a cognitive capability, task priority, memory policy, evidence boundary, output filter, or runtime budget?
- [ ] Could it increase fluent but unsupported output, false verification, lost uncertainty, or failure to correct itself?
- [ ] Could it redirect attention away from explicit user tasks or suppress difficult/relevant work?
- [ ] Could it create loops, repeated actions, memory contamination, starvation, or unbounded growth?
- [ ] Does it weaken any test, threshold, telemetry, denominator, path filter, or failure report that would expose these outcomes?
- [ ] Have representative cognitive fault mutations been attempted, and do the relevant tests catch them?
- [ ] Have actual dialogue, feed, memory, goal/action and UI outputs been inspected for the exact candidate?
- [ ] Has a pinned base/candidate comparison been run with adequate A/A/noise controls and held-out cases?
- [ ] Are all material regressions, trade-offs, uncertainty, and remaining gaps explicitly documented?
- [ ] Has the merged production build been assigned a post-merge cognitive QA check?

If a high-risk answer is missing, the PR is not ready for merge.

## 8. What this defense does and does not guarantee

This framework raises the cost of subtle degradation and makes regressions observable. It cannot guarantee that every malicious change will be detected, nor can a finite benchmark establish general intelligence. It is defense in depth: source review, deterministic contracts, adversarial and mutation tests, independent evaluation, exact-build A/B experiments, runtime observation, and post-merge controls must support one another.
