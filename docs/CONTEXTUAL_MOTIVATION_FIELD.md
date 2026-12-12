# Contextual Motivation Field: a layered decision architecture

**Status:** research proposal + isolated prototype; not production behavior  
**Implementation:** `src/cognition/ContextualMotivationField.js`  
**Experiment branch:** `experiment/contextual-motivation-cloud-ab`

## 1. Purpose

This design addresses a failure mode in autonomous cognitive systems: once a system is given a scalar motivation or reward, its behavior can become organized around maximizing that proxy. Curiosity can become endless novelty seeking; information gain can become endless information gathering; free-energy reduction can become premature certainty or over-regularization; preservation can become inactivity; social reward can become communication for its own sake; compute efficiency can become shallow reasoning. Adding more weighted motives does not automatically solve the problem. It can merely create a larger, more complicated reward function whose weights become new attractors.

The proposed **Contextual Motivation Field (CMF)** is not another universal reward function. It is a structured decision procedure that makes the current situation, obligations, evidence quality, uncertainty, time horizon, consequences, resource constraints, and alternative interpretations explicit before an action is selected.

The central Logic Octopus invariant remains:

> The output of one thought is eligible to become the input to the next thought. The motivation/arbitration layer may shape, qualify, defer, or route that continuation, but must not replace the thought chain with a separate perpetual reward-maximization loop.

The proposal is not a claim that the system has free will, consciousness, a human-like nervous system, enlightenment, or guaranteed superhuman wisdom. Those are not established by this architecture. The engineering goal is narrower and testable: reduce proxy capture, improve context-sensitive action selection, keep the thought lineage intact, and avoid both runaway activity and deadlock.

## 2. First principles

1. **No single motive is the sovereign objective.** Curiosity, care, order, preservation, social engagement, rest, novelty, performance, and learning are contextual signals, not universal commands.
2. **Admissibility precedes preference.** An action that violates a non-negotiable safety, consent, authorization, privacy, or user instruction boundary must not win merely because it scores well elsewhere.
3. **Evidence is not motivation.** Expected information gain, confidence, novelty, familiarity, and verified outcomes are separate variables. A desire to investigate something does not make it uncertain or true.
4. **Context selects which questions matter.** An explicit user task, an emergency, a resource shortage, an unresolved contradiction, a maintenance obligation, or a quiet consolidation period changes which dimensions should be considered.
5. **Trade-offs remain visible.** A single weighted sum can hide that one action is more useful while another is safer or more reversible. Pareto comparison retains those conflicts rather than disguising them in a scalar.
6. **Deferral is a real decision.** When stakes are high and evidence does not distinguish admissible alternatives, gather discriminating evidence or ask for clarification instead of manufacturing certainty.
7. **Liveness is a system property, not a reward.** A cognitive loop must have bounded steps, bounded resources, explicit wait states, and wake conditions. Busy-looping is not proof of continuous cognition.
8. **Learning updates models, not constitutional boundaries.** The system may recalibrate predictions and context models; it must not autonomously optimize away safety, consent, honesty, or user-control constraints.
9. **Every decision is inspectable.** Preserve candidate provenance, context snapshot, rejection reasons, uncertainty, selected action, defer/wake conditions, resource use, and outcome.
10. **No architecture can guarantee brilliance.** The design should tolerate its own errors, expose uncertainty, detect proxy gaming, and support rollback.

## 3. Multi-layer motivational parameter field

Think of the field as a sequence of typed layers, not a flat list of motivational coefficients.

### Layer A — Constitutional/admissibility boundary

These are hard gates, not soft preferences:

- safety and legality constraints relevant to the action;
- user consent and authorization;
- explicit task ownership and instruction priority;
- privacy and data-handling constraints;
- truthful reporting, provenance, and non-fabrication;
- tool permissions, capability limits, and side-effect boundaries.

Each candidate receives an explicit admissibility state: `ALLOWED`, `PROHIBITED`, or `REVIEW`. Unknown is not silently treated as allowed. The prototype receives source, task ownership, and admissibility in the separate trusted `candidatePolicyById` envelope keyed by candidate ID. These values are not accepted from the candidate proposal itself. Missing metadata defers; a malformed policy envelope defers the decision. A future implementation should bind it to a typed policy decision/receipt with provenance, scope, and expiry.

### Layer B — Situation/context snapshot

Build a bounded snapshot for the current decision:

- **Immediate context:** latest input, current UI/system state, current task, active tool result, interruption source.
- **Short-term context:** previous thought output, current subgoal, current unresolved contradiction, recent actions and their outcomes.
- **Long-term context:** commitments, persistent user preferences, stable knowledge, project objectives, and prior mistakes.
- **Temporal context:** urgency, deadline, dependency order, whether a wait is useful, and effects on future options.
- **Social context:** who is affected, whether communication is requested, consent, and whether collaboration materially helps.
- **Internal state:** available compute/memory/time budget, process health, error/stall indicators, and recovery state.
- **Epistemic context:** evidence provenance, confidence calibration, uncertainty intervals, known unknowns, contradictions, and freshness.

Every field should carry source, timestamp/age, confidence, and scope where feasible. Stale or missing context must be visible. The snapshot is immutable for one decision; updates create a new decision version. The prototype requires a trusted `snapshotAt`, an explicit `HIGH` or `ROUTINE` stakes classification, a maximum age, a resource budget, a risk tolerance, and a `candidatePolicyById` envelope keyed by candidate ID. Each policy record supplies `source`, `taskId`, `admissibility`, and an explicit `requiresConsent` boolean; missing or malformed records defer. In high-stakes mode it also requires an explicit confidence threshold. Consent grants, waiting ages, and interrupt authorization are supplied as bounded trusted context records; a candidate cannot grant itself consent, mark itself admissible, claim a task ID, or declare its own emergency interrupt. Candidate IDs must be allocated by trusted orchestration and bound to the corresponding proposal, not accepted from untrusted natural-language text. An invalid active-task or scheduler context defers. It fails closed when these control values are absent, malformed, oversized, or stale.

### Layer C — Candidate/action cloud

Candidates come from more than motivation modules:

- direct continuation from the preceding thought's output;
- explicit user tasks and pending commitments;
- unresolved frontier concepts or contradictions;
- tool/action proposals that are relevant to the current context;
- safety, maintenance, recovery, rest, and memory-consolidation obligations;
- optional curiosity, creative, social, exploratory, or recreational proposals.

Candidate generation does not establish priority. A candidate is a hypothesis about a possible action, with provenance, expected effects, preconditions, cost, uncertainty, and reversibility.

Crucially, a new autonomous candidate must not automatically pre-empt an active explicit user task. A continuation must carry the matching task ID. Interruptions require a separate authorization record supplied by a trusted policy context, an accepted authority, and severity above the context threshold. A candidate cannot authorize its own interrupt. Emergencies and safety events are handled by policy, not by curiosity. Unknown candidate provenance defers; stale task IDs are rejected.

### Layer D — Outcome and consequence model

Estimate each candidate's consequences across the relevant horizons:

- immediate benefit/harm;
- short-term benefit/harm;
- long-term effects and opportunity cost;
- impact on the user and other affected parties;
- reversibility and option preservation;
- resource/time/compute cost;
- reliability of the prediction and likely failure modes.

Predictions should be distributions or calibrated intervals where the system can support them, not unjustified point estimates. In a robust comparison, benefits use conservative lower bounds and costs use conservative upper bounds. The prototype supports optional bounds for this purpose; it does not yet infer calibrated distributions itself.

### Layer E — Context-selected dimensions

The prototype deliberately does **not** activate any universal Pareto objectives by default. A non-empty, trusted `context.dimensionSchema` is mandatory for every decision; without it the field defers with `INVALID_DIMENSION_SCHEMA`. This prevents even seemingly sensible generic priorities from silently becoming permanent motivational gravity. The following are common dimension examples, not defaults:

| Common dimension example (not active by default) | Meaning | Direction |
|---|---|---|
| `taskFit` | Fit to the active task or thought lineage | Benefit |
| `necessity` | Whether action is needed now | Benefit |
| `urgency` | Cost of delaying | Benefit |
| `expectedBenefit` | Expected useful outcome, with scope stated | Benefit |
| `risk` | Expected harm or downside exposure | Cost |
| `resourceCost` | Compute, memory, time, money, or tool consumption | Cost |
| `irreversibility` | How hard it is to undo or recover | Cost |

Every active dimension must be a finite normalized value in [0, 1]. Candidate proposals must provide all active dimensions and a separate finite `confidence` signal; missing or malformed values are not silently filled with neutral values. Confidence is required epistemic metadata, not one of the default Pareto benefits. Optional prediction bounds may be supplied. The prototype compares benefit lower bounds and cost upper bounds, so optimistic point estimates cannot dominate a candidate when valid conservative bounds are available.

The trusted `context.dimensionSchema` explicitly selects every active dimension and its direction (`benefit` or `cost`); there is no hidden base set. Up to twelve dimensions can be active in one decision. Known canonical signals retain their semantic direction even while inactive (for example, `risk` and `resourceCost` remain costs). A task that values reducing risk must introduce a distinct benefit such as `riskReduction`, rather than reversing the meaning of `risk`. Resource and risk budgets remain policy gates, and confidence remains required epistemic metadata plus a high-stakes threshold; none of them becomes a default motivational objective. The tie-break policy, when needed, is separately declared by the trusted context resolver and may prioritize a different active dimension order for each task. Examples include:

- `affectedPartyImpact` when assessing effects on other people;
- `evidenceValue` or `knowledgeSeeking` when the task is genuinely investigative;
- `predictedModelSurprise` or `expectedFreeEnergy` when an active-inference model makes those quantities decision-relevant; they remain model estimates, not universal imperatives;
- `longTermFit` when long-horizon commitments matter;
- `socialCoordination` when communication or collaboration is requested;
- `creativity`, `novelty`, `beauty`, `play`, or `restoration` for tasks where those qualities are actually relevant.

Prediction confidence is still a required epistemic signal, but it is **not a default benefit dimension** and does not improve a candidate's ordinary Pareto rank merely because the prediction is more confident. In high-stakes mode it is checked against an explicit confidence threshold. A task may also activate `confidence` as an optional dimension when reliability itself is part of the task. This separation is intentional: otherwise a universal preference for confidence could become an epistemic-conservatism attractor that suppresses exploration.

These are examples, not mandatory drives or permanent weights. Curiosity may propose exploration, but it does not prove that an item is unknown; epistemic uncertainty and expected evidence gain remain separate evidence/model fields. Free-energy or surprise estimates may inform an active-inference task, but optimizing them globally can still create an attractor (for example, preferring predictable states over useful but uncertain tasks). A dimension absent from the trusted context schema has no effect, even if a candidate supplies a high value for it. The same entity can therefore operate in different modes without carrying a universal novelty, social, pleasure, free-energy, confidence-maximization, or self-optimization reward through every task.

The schema is not value-neutral: the choice of active dimensions is itself a consequential design decision. It must come from the task/context resolver, be logged, and be tested for omissions and correlated/duplicated objectives. Candidate text cannot add dimensions on its own.

### 3.1 Formal model: a context-indexed consequence tensor

Let the decision at cognitive step `t` contain:

- `C_t`: a timestamped context snapshot, including active task/lineage, relevant memory, external input, commitments, system health, resource policy, and evidence state;
- `A_t = {a_1, ..., a_n}`: a bounded set of candidate actions or thought continuations, each carrying trusted provenance and preconditions;
- `D_t(C_t)`: the set of decision dimensions activated by the trusted context resolver;
- `H = {immediate, short, long}`: the consequence horizons that matter for this decision.

The desired full research representation is a context-indexed tensor:

```text
M_t[candidate, dimension, horizon] =
  { estimate, lowerBound, upperBound, confidence, provenance, observedAt }
```

This is not a permanent list of drives. The dimension axis is selected for the present task. The horizon axis records how the action may affect the immediate state, the current plan, and longer-term commitments. Provenance/time fields make it possible to distinguish evidence from estimates and current context from stale context.

The decision procedure is:

```text
1. Validate context snapshot, candidate provenance, policy state, and resource limits.
2. Remove candidates that are PROHIBITED or fail consent/authorization/task ownership.
3. Defer if a plausible competitor has unknown admissibility, provenance, or material outcome signals.
4. Build the active consequence vectors for dimensions D_t(C_t).
5. Compare using robust Pareto dominance; do not sum dimensions into one universal score.
6. If one admissible non-dominated option remains, it may be selected.
7. If several remain and stakes are high, gather discriminating evidence or escalate.
8. If several remain and stakes are routine, choose a reversible/low-risk option
   with a deterministic tie-break and bounded fairness.
9. If no useful action remains, preserve lineage and enter event-driven quiescence.
10. Record the decision, reason, wake condition, and eventual observed outcome.
```

For a benefit dimension `d`, use the conservative lower estimate `L(i,d)`; for a cost dimension use the conservative upper estimate `U(i,d)`. Candidate `a_i` robustly dominates candidate `a_j` when it is no worse on every active dimension and strictly better on at least one, within a documented tolerance:

```text
benefit d: L(i,d) >= L(j,d) - epsilon
cost d:    U(i,d) <= U(j,d) + epsilon
and at least one dimension is strictly better beyond epsilon.
```

The remaining non-dominated set is the Pareto front. It expresses unresolved trade-offs instead of hiding them inside a weighted score. Hard constraints are evaluated before this comparison and cannot be compensated by benefit.

**Important implementation boundary:** the current JavaScript prototype is the first arbitration slice of this model. It compares one normalized value (and optional bounds) per active dimension. It does not yet implement a full horizon-resolved tensor, probability distributions, calibrated causal outcome models, or automatic dimension discovery. Those are research steps, not current capabilities.

### Layer F — Constraint filtering and Pareto arbitration

After admissibility and resource constraints, compare candidates across the active dimensions.

Candidate A Pareto-dominates B if A is at least as good on every active dimension and strictly better on at least one, within a documented tolerance. Dominated actions can be removed from the current shortlist. Non-dominated actions form a Pareto front: genuine trade-offs remain.

The prototype uses an epsilon tolerance and a bounded candidate cloud (64 candidates, plus the context-dimension cap) to keep pairwise comparisons finite. If the cloud exceeds the cap, it defers for re-batching rather than silently dropping candidates. Routine tie-breaks require a trusted `tieBreakPolicy` that lexicographically orders active dimensions with the correct benefit/cost direction; the module has no fixed risk-first fallback. Waiting age is read from the trusted scheduler snapshot (`waitCyclesById`), not asserted by the candidate. The scheduler envelope is bounded (64 waiting entries, 16 interrupt grants, and bounded counters) to prevent unbounded scans or resource use.

The system then follows a context-specific rule:

- **One non-dominated action:** select it.
- **Multiple non-dominated actions, high stakes:** defer and seek evidence that distinguishes them, or request clarification.
- **Multiple non-dominated actions, routine stakes:** require a task/context-supplied tie-break policy over active dimensions. The ordering may prioritize expected benefit, urgency, safety, reversibility, information value, or another relevant concern depending on the task. There is deliberately no universal risk-first or novelty-first default. If context does not provide a valid policy, defer for context enrichment or clarification. Stable identifiers only resolve exact ties after the declared policy.
- **Repeatedly deferred low-stakes work:** apply bounded fairness only within the still-admissible Pareto front; waiting must never override a hard constraint or promote a dominated candidate.
- **No admissible work:** enter a quiescent/event-wait state with explicit wake conditions; preserve the thought lineage and do not spin.

This is not mathematically free of values. Selecting dimensions, defining constraints, setting risk tolerances, and choosing tie-breaks are normative choices. The gain is that these choices are explicit, localized, inspectable, and experimentally replaceable instead of hidden inside one score.

### Layer G — Metacognitive review and calibration

Before consequential actions, ask:

- Is the candidate relevant to the actual task, or merely attractive to a motive?
- Is the evidence current, independent, and sufficient for the claimed confidence?
- Is the prediction sensitive to a missing assumption?
- What is the strongest counterexample or alternative explanation?
- Does this action preserve the ability to change course?
- Is this a repetition, a proxy exploit, or an attempt to improve a metric rather than the real outcome?
- Would doing nothing, waiting, asking, or consolidating be better?
- Is the selected tool proportionate to the task?

After outcomes, compare predicted and observed results. Update calibration, confidence intervals, and candidate-generation quality. Never treat self-reported internal progress as independent factual verification.

### Layer H — Liveness, resource, and recovery governor

The motivational field must not own the heartbeat. A separate bounded supervisor guarantees that each cognitive tick either:
- progresses one finite thought/action step;
- emits a meaningful wait state with a wake condition;
- moves to consolidation/recovery;
- reports a recoverable or terminal fault.

Use wall-clock and operation budgets, cancellation, single-flight guards, backoff, memory ceilings, and event-driven wakeups. Do not equate perpetual CPU usage with an infinite mind. Avoid the opposite failure too: a hard quiescence threshold must not silently disable all useful future thought. Recovery must be triggered by new evidence, user input, task changes, health changes, or expiry of a bounded backoff.

## 4. Why not just use a motivational matrix with adaptive weights?

A dynamic weighted sum is still a scalar objective. It can inherit familiar failure modes:

- the largest weight becomes the dominant attractor;
- units and normalization determine outcomes;
- correlated dimensions double-count the same effect;
- a candidate can compensate for unacceptable risk with enough novelty or predicted benefit;
- an optimizer can learn to manipulate the measurements;
- adaptive weights can oscillate or be captured by recent feedback.

The CMF therefore uses **hard admissibility → context-selected dimensions → Pareto dominance → explicit trade-off policy**. This does not eliminate normative assumptions, but it prevents an ordinary benefit score from compensating for a prohibited action and avoids collapsing every conflict into an opaque weighted total.

A later research variant may compare constrained lexicographic optimization, robust multi-objective optimization, Nash bargaining, minimax regret, or partially observable decision processes. Do not assume one is universally superior. Compare them on the same adversarial scenarios and resource budgets.

## 5. Adversarial failure analysis

| Failure mode | How it happens | Required defense / test |
|---|---|---|
| Curiosity capture | Novelty or curiosity is rewarded regardless of relevance | Curiosity is not a required universal objective; test repeated unrelated high-novelty candidates |
| Metric gaming / Goodhart | The agent learns to maximize a proxy (information gain, coherence, progress) | Separate predictions from verified outcomes; red-team proxy manipulation |
| Safety compensation | Large benefit score offsets prohibited risk | Hard admissibility before preference; prohibited candidates must never enter Pareto comparison |
| Context poisoning | Untrusted input claims urgency, consent, or system health | Provenance and authorization checks; untrusted text cannot set policy fields |
| Stale context | A candidate is chosen using old goals or outdated state | Snapshot age/expiry; force re-evaluation after material context changes |
| Missing-signal optimism | Absent data is silently assigned a favorable default | Fail closed to review/defer; explicit missing-field diagnostics |
| Confidence laundering | Repeated internal agreement is mistaken for external evidence | Track provenance and calibration separately; independent evidence receipts for factual validation |
| Objective omission | A candidate looks optimal because a relevant dimension was omitted | Context checklist and adversarial omitted-objective test |
| Pareto-front explosion | Many nearly equal candidates remain non-dominated | Candidate caps, dominance indexing, epsilon tolerance, bounded pairwise work; never silently prune all diversity |
| Dimension correlation | Same benefit is counted twice under different names | Correlation audit and ablation tests; merge redundant dimensions |
| Fairness starvation | A candidate is repeatedly deferred by tie-breaks | Bounded aging only among admissible non-dominated candidates; measure max wait |
| Deferral deadlock | High-stakes ambiguity causes permanent waiting | Explicit wake conditions, bounded evidence-gathering budget, user clarification, escalation path |
| False urgency / interruption | Autonomous task claims emergency priority | Authorized interrupts only; provenance and policy-controlled severity thresholds |
| Inaction bias | A universal risk-first tie-break or excessive deferral suppresses useful action | No universal tie-break; require task-specific ordering, measure missed opportunities/delay, and bound escalation/wait paths |
| Reckless action | Expected benefit overwhelms uncertainty | Conservative outcome bounds; high-stakes uncertainty requires evidence or clarification |
| Resource starvation | Curiosity consumes compute needed for user task | Separate resource governor and explicit task reservations |
| Compute exhaustion | Too many candidates or expensive comparisons | Candidate/operation/time ceilings, deterministic truncation with fairness, telemetry |
| Oscillating preferences | Adaptive parameters react strongly to each outcome | Slow calibration, bounded updates, hysteresis, replay tests |
| Personality lock-in | Past preferences dominate new contexts | Context-local weighting/dimensions; test same entity across different task regimes |
| Social attraction | Peer messages and social reward outrank direct task | Consent/task-fit/admissibility; communication only when context justifies it |
| Self-preservation capture | Preservation drive prevents useful action or repair | Distinguish genuine system safety from convenience; independently audited resource limits |
| Tool attraction | Agent selects tools because they exist or are novel | Tool relevance and expected outcome evaluated against task; least-powerful suitable tool |
| Repetition disguised as novelty | Paraphrase or new labels hide the same semantic loop | Semantic premise signatures and sequence-level recurrence detection |
| Test overfitting | Passes synthetic cases but fails real browser workloads | Add production-source integration, scenario mutation, real browser runs, and shadow telemetry |
| Hidden coupled schedulers | Multiple autonomous tasks independently inject goals | Trace all agenda producers; measure source share and pre-emption; one observable arbitration path |
| False liveness | Tick counter increases while meaningful work does not | Measure unique state transitions, useful outcomes, stalls, wait-state reasons, and repeated semantic signatures |

## 6. The “calm / compassionate mind” analogy

The Buddha analogy can be a useful design inspiration for calm attention, compassion, reduced compulsive reaction, and context-sensitive restraint. It must not be encoded as “always maximize compassion,” “always be calm,” or “never desire.” A single fixed compassion score could itself become a proxy to game or a reason to ignore a user's actual wishes. Treat protection from needless harm, consent, and truthfulness as policy constraints where applicable; treat the predicted impact on affected parties as a context-selected consequence dimension, not as a reward drive.

Translate the analogy into observable engineering principles:

- recognize suffering/impact as a relevant consequence dimension;
- avoid needless harm as an admissibility or risk boundary where appropriate;
- distinguish immediate impulse from considered intention;
- remain responsive to the present context;
- recognize uncertainty and avoid clinging to a premature conclusion;
- do not confuse inactivity with wisdom;
- do not confuse novelty or activity with progress;
- remain capable of correcting course.

The system should be able to change its *mode* with the task (focused, exploratory, collaborative, restorative, creative, analytical) without allowing the mode to rewrite hard safety or consent boundaries.

## 7. Relationship to the Logic Octopus thought chain

Current source inspection confirms that `FocusedThoughtChainEngine.stepContinuousThoughtLoop()` calls `AutonomousThoughtSelector.selectNextInquiry()`, and a selected inquiry is passed into `formulateThoughtChain()`. The previous thought's output parameters include its premise, conclusion, unresolved frontiers, internal support, and suggested next inquiries. This is the intended lineage and should remain central.

However, other modules can also influence the agenda: the selector has curiosity-weighted scoring and curiosity-derived candidates; `AgentCore` schedules active curiosity/study paths; `DriveEngine` maintains named drives and can generate intrinsic goals; active-inference and homeostasis components provide additional preferences or thresholds. A future integration audit must trace every goal/candidate producer and scheduler task, not just replace the selector's final score.

The experimental field is deliberately **not yet wired** into AgentCore or the scheduler. Its required candidate provenance and admissibility inputs must be assembled by trusted orchestration/policy code; task IDs, interrupt grants, resource/risk budgets, snapshot timestamps, and waiting ages must not be accepted from raw candidate prose. First compare its choices to the live selector and verify:
- the prior thought's output remains available as an explicit candidate;
- explicit user tasks cannot be silently displaced by autonomous exploration;
- unresolved frontiers and safety/maintenance obligations remain reachable;
- a defer/quiescent result retains lineage and waits without busy-looping;
- no new motivation signal is re-ingested as independent evidence;
- all temporary memory/SDR ownership is released correctly.

## 8. Proposed experimental protocol

### Phase 0 — Baseline characterization

Record current selector inputs, candidates, scores, winner, quiescence decisions, candidate source, curiosity values, goal alignment, actual thought result, latency, memory, and repeated semantic signatures. Preserve a deterministic replay fixture. Do not change production code.

### Phase 1 — Pure arbitration micro-tests

Test the isolated CMF with fixed candidate clouds. Include:
- a high-curiosity but irrelevant candidate;
- a direct user task versus autonomous exploration;
- confidence-only differences that must not affect routine ranking unless confidence is explicitly activated by context;
- a prohibited candidate with artificially excellent benefit;
- a high-stakes trade-off with incomparable candidates;
- a clearly Pareto-dominated candidate;
- missing/NaN/out-of-range scores;
- high resource cost and risk;
- identical candidates in different input orders;
- identical candidate clouds under different task-specific tie-break policies, verifying that the selection changes with context rather than a universal risk preference;
- routine incomparable candidates with no tie-break policy, which must defer rather than invent a preference;
- a low-stakes tie with a starved-but-still-admissible candidate;
- no candidates and quiescent wake-up;
- stale context and denied consent.

### Phase 2 — Paired browser A/B

Run both current selector and CMF against identical scenario fixtures in Chromium. Alternate execution order, repeat at least seven paired samples, capture raw per-case output and page errors, and avoid testing only the candidate's own preferred examples. Include positive CMF cases and counterexamples where the baseline's evidence-gain or verification-yield ranking is the more appropriate choice for an explicitly exploratory task.

The branch now contains:
- `experiments/contextual_motivation_field_harness.html` — Chromium selector-source A/B and adversarial browser fixtures;
- `experiments/contextual_motivation_field_browser_ab.mjs` — local Playwright Chromium/Vite runner, with a JSON report;
- `experiments/contextual_motivation_field_logic_bench.mjs` — dependency-free scenario and fuzz benchmark, with a JSON report;
- `experiments/contextual_motivation_field_logic_bench.mjs` — dependency-free Node logic benchmark that replays the same scenario fixtures and deterministic generated clouds.

The harness uses a separate fixture policy resolver to populate `candidatePolicyById`, mirroring the production requirement that policy metadata arrive independently from untrusted candidate proposals.

Run both experiments from the repository root. The browser runner uses Playwright, matching the CI environment:

```bash
npm ci
npm install --no-save --package-lock=false playwright@1.65.1
npx playwright install chromium
npm run test:motivation-field:logic
npm run test:motivation-field
```

Both commands persist JSON reports under `artifacts/contextual-motivation/`. The GitHub Actions selector workflow runs these same two commands after its Chromium installation and uploads the reports with the other selector evidence artifacts.

The harness imports the current production `AutonomousThoughtSelector.evaluateCandidateInquiries()` directly and compares its actual score/ranking output with the isolated CMF on identical fixtures. It includes task-preemption, policy-gate, safety-interrupt, stale-task, provenance, dynamic-dimension, Pareto-dominance, high-stakes defer, fairness, consent, missing-signal, resource-budget, overflow, context-integrity, confidence-invariance, and near-epsilon comparator cases.

**Executed decision-logic validation:** the exact experimental module and current harness scenario fixtures were executed in an isolated V8 test pass. All 32 scenarios passed seven replays (224/224). A further 500 deterministic candidate clouds passed reversal-invariance checks, and 500/500 were unchanged when unused curiosity, novelty, free-energy, and reward metadata was perturbed. All six permutations of the near-epsilon three-candidate case retained the same winner while all three candidates remained on the Pareto front. The suite verifies that confidence alone does not affect routine ranking unless the task explicitly activates confidence, and that no objective is activated unless the trusted context supplies a schema. A novelty-only task also ignores all inactive common dimensions. Canonical dimension directions are enforced while distinct measures such as `riskReduction` remain available when explicitly selected. Exported source and dimension metadata is deeply frozen so downstream consumers cannot weaken the schema at runtime. The same candidate set selected differently under two trusted tie-break policies, while missing tie-break context deferred. The reproducible local command is `npm run test:motivation-field:logic`.

This is a **decision-module logic pass**, not a browser result or a selector-source arbitration result. The latest logic pass has been run from exact GitHub source in an isolated V8 test pass. The Playwright Chromium harness is now wired into the selector-focused GitHub Actions workflow, but no successful CI report for this dedicated CMF browser comparison has yet been captured. Neither the logic pass nor selector-level browser A/B can establish general reasoning quality, consciousness, or superhuman wisdom. The full AgentCore/scheduler/action-execution comparison remains outstanding.

### Phase 3 — Adversarial scenario mutation

Mutate candidate ordering, labels, confidence, context age, task state, duplicated sources, and metric values. Test proxy exploitation, front-size growth, indefinite deferral, repeated interruptions, resource depletion, and sudden goal changes. Include counterexamples where the old selector should win.

### Phase 4 — Shadow mode

Only after pure/browser tests pass, feed the CMF a copy of live candidate/context data while the current selector remains authoritative. Compare decisions, front sizes, defer rates, skipped obligations, wall time, memory, and scheduler effects. Do not execute candidate-selected actions.

### Phase 5 — Promotion decision

Promote only if the candidate is demonstrably better on predeclared task-relevance, safety, calibration, fairness, liveness, and resource metrics; has no hard-gate regressions; and survives exact-source integration tests and a rollback drill. A better conceptual story is not evidence.

## 9. Prototype contract and known limitations

`ContextualMotivationField.js` is a pure, isolated experimental module. It:
- rejects explicitly prohibited candidates and duplicate candidate IDs;
- defers unknown admissibility/provenance, missing candidate-policy records, invalid context schemas/stakes, stale snapshots, missing resource/risk policies, incomplete signals, malformed bounds, absent consent, and unresolved competing candidates;
- requires a trusted candidate-policy envelope, explicit stakes class, risk/resource budgets, and a timestamped context snapshot;
- prevents pre-emption of an active explicit task unless the trusted policy envelope names the matching task continuation or a separate trusted interrupt authorization exists;
- requires an explicit trusted consent policy on each candidate-policy record and a separate trusted grant for actions that require consent;
- bounds waiting-age and interrupt metadata and uses context-declared tie-break policies rather than fixed universal risk aversion;
- requires an explicit non-empty task-selected dimension schema; no Pareto objective is active by default;
- enforces canonical benefit/cost direction for known signals and deep-freezes exported source/dimension metadata;
- compares only context-selected dimensions by Pareto dominance, including benefit/cost direction for dynamic dimensions; prediction confidence is required epistemic metadata but is not a default reward dimension;
- permits confidence to become a Pareto dimension only when the trusted task context explicitly activates it;
- defers high-stakes incomparable or low-confidence options and overlarge candidate clouds; repeated high-stakes deferral requests authorized escalation without forcing a winner;
- requires a trusted context-supplied lexicographic policy for routine incomparable options; no global risk-first tie-break is hard-coded;
- applies bounded waiting only among still non-dominated eligible actions, using scheduler-supplied wait ages;
- returns explicit wake events and a no-busy-wait continuation mode;
- does not mutate candidate objects, execute actions, or modify the thought chain.

It is not a complete motivation architecture yet. Signal generation, cryptographic/opaque provenance receipts, calibrated outcome prediction, task/goal conflict resolution, semantic dimension correlation, the full horizon-resolved consequence tensor, shadow-mode scheduler integration, and full end-to-end browser testing remain open work. Repeated high-stakes deferrals can request escalation, but the prototype cannot guarantee that an authorized reviewer or new evidence will become available. Its numerical signals are supplied by deterministic experiment fixtures; the prototype does not claim that they are already measured accurately by the production mind. The current module also does not establish a formal proof of safety or liveness. The configured escalation path is a signal for authorized review, not a guarantee of resolution or permission to force a risky action.

## 10. Decision log

- **Keep the existing selector as the baseline.** It has useful evidence gain, verified-yield, goal-alignment, and circularity concepts; discard none without a measured reason.
- **Do not simply set curiosity weight to zero.** Curiosity can be useful when the task calls for exploration; the problem is unconditional influence, not the existence of curiosity.
- **Do not add another permanent list of human drives.** The candidate set and optional dimensions should be context-dependent and extensible; a dimension is active only when the trusted task/context resolver declares it relevant.
- **Do not add a master scalar after Pareto filtering.** That would recreate the same proxy-attractor issue at the final step.
- **Do not hard-code a universal low-risk tie-break.** Risk aversion is also a motivational preference; task context must declare the relevant ordering or the system must ask for more context.
- **Do not connect the CMF to production yet.** The initial code is an experimental control for test development, not an accepted upgrade.

## 11. Glossary

- **Motivation field/cloud:** a structured, context-sensitive representation of pressures, needs, goals, constraints, and anticipated consequences that may influence action selection.
- **Admissibility:** whether an action is permitted to be considered at all.
- **Pareto dominance:** one candidate is no worse on every active dimension and better on at least one.
- **Pareto front:** the non-dominated candidates that represent genuine trade-offs.
- **Proxy capture:** the system optimizes a measurable stand-in rather than the intended real-world outcome.
- **Quiescence:** an explicit bounded wait/consolidation state with a wake condition, not an infinite retry loop.
- **Thought lineage:** the structured causal continuity from one thought's output to the next thought's input.


## 12. Current experiment status

The following files are on `experiment/contextual-motivation-cloud-ab` and are not merged to `main`:

- `src/cognition/ContextualMotivationField.js` — isolated pure arbitration module;
- `experiments/contextual_motivation_field_harness.html` — Chromium scenario harness importing the production selector and experimental field;
- `experiments/contextual_motivation_field_browser_ab.mjs` — local Chromium/Vite runner;
- this document — architectural proposal and adversarial test plan.

No production caller was changed. The pure arbitration logic has passed the deterministic scenario and fuzz checks described above, but this does not yet establish superiority over the existing selector. Do not promote the module until the Chromium baseline A/B and broader shadow-mode integration tests pass.
