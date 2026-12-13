# Goal Completion Proof Gate

**Status:** isolated research primitive. Not wired into ActionStreamEngine, GoalManager, graph utility updates, drives, predictive precision, coherence, fitness, or memory.

## Why this is the next high-return boundary

The current ActionStreamEngine increments goal progress by a fixed `0.35` whenever it classifies a returned result as successful. Once progress reaches `0.85`, or when no queued tasks remain, it produces a goal-outcome artifact and calls `GoalManager.completeGoal(currentGoal.sdr, true)`.

GoalManager can match that exact SDR object and proceed to remove the active goal after checking only whether active subgoals remain. The goal record does not currently contain a structured required-postcondition list, and this completion path does not receive a verified proof that the goal's intended state was achieved.

Completion is consequential: GoalManager logs the goal as completed, may synthesize a macro chunk, increases utility on active graph nodes, reduces intrinsic drive, raises predictive precision, propagates belief changes, reports successful delegation, removes the goal, increases agent coherence and fitness, and records internal state. A false completion can therefore contaminate multiple learning and motivational pathways at once.

## Core design

The gate accepts a trusted goal specification with one or more explicit required postconditions. Each condition carries:
- A stable condition ID and description.
- A verification kind, interpreted by a separately governed verifier registry.
- An allowlist of verifier issuer IDs.
- A required independent-verifier quorum.
- A maximum evidence age.

An external trusted spec authority must approve the goal's complete postcondition list before registration. A separate set of trusted verifiers issues proof receipts for individual conditions. The spec-issuer and proof-issuer allowlists must be disjoint, and every condition's verifier list must be a subset of the configured proof-issuer allowlist. The receipt binds the exact goal ID/revision, condition ID, verdict, observation time, evidence reference, and verifier issuer.

The gate reports one of these states:
- `PENDING`: there is no evidence for at least one required condition.
- `PARTIALLY_VERIFIED`: some conditions or verifier quorum members are confirmed, but not every condition is satisfied.
- `VERIFIED`: every required condition has fresh, authorized, quorum-satisfying `SATISFIED` proof.
- `CONTRADICTED`: at least one condition has fresh quorum evidence that its required state is false.
- `CONFLICTED`: approved verifiers disagree about the same observation.
- `STALE`: one or more required conditions only have expired evidence.
- `UNKNOWN`: the goal has not been registered.

No percentage threshold exists. All registered conditions are conjunctive: 9 out of 10 satisfied does not permit completion. A missing condition does not become success because the task queue is empty.

## Temporal and provenance rules

- Every goal must have at least one registered required postcondition; empty specs fail closed.
- Spec and proof receipts have distinct scopes and disjoint trusted issuer allowlists; a spec-authority key cannot certify postcondition results.
- Every condition's verifier IDs must belong to the configured global trusted proof-issuer allowlist.
- Every proof must match the exact goal revision and condition and be measured no earlier than goal registration.
- Verifier receipts must post-date the observation and cannot be future-dated relative to the caller's evaluation time.
- The configured condition verifier allowlist is checked in addition to the global trusted issuer list.
- Quorum counts distinct verifier issuer IDs, not repeated submissions from the same verifier.
- Conflicting trusted verifier verdicts at the same observation timestamp block completion.
- A late-arriving older observation cannot overwrite a newer observation.
- Proofs become stale after the condition's configured maximum age; a newer verified observation is required to refresh them.
- Receipt/proof replay, ID collisions, malformed DTOs, and accessor-bearing fields are rejected. Descriptor values are copied without reading accessor getters. The input contract requires plain data-transfer objects from the trusted adapter; JavaScript cannot generically identify a Proxy without invoking its traps, so descriptor-tampering payloads are additionally checked against the separately authenticated receipt.
- State is private, snapshots are immutable, and capacity is bounded. Full capacity rejects new records rather than silently deleting history.

The proof gate returns `completionAllowed: true` only when status is `VERIFIED`. It has no `completeGoal`, reward, node-utility, fitness, drive, or coherence method. The caller must still check its existing subgoal/dependency rules and then perform completion as a separate policy-controlled step.

## Trust boundary

This module validates receipt shape, scope, issuer allowlists, payload bindings, and time constraints. It enforces disjoint spec-authority and proof-authority key sets, and rejects condition verifier IDs that are not in the proof-authority allowlist. It does **not** implement cryptographic signature verification. The surrounding trust service must authenticate signatures and issue trusted immutable DTOs before calling the gate. Synthetic tests model that already-authenticated caller; they do not prove external truth.

Disjoint key IDs do not, by themselves, prove genuine independence. The trusted issuer registry must bind proof issuer IDs to independent actors or control domains and prevent one actor from creating multiple Sybil identities to satisfy a quorum. This gate counts distinct configured IDs; it cannot establish organisational independence.

The DTO boundary also matters: the gate expects bounded, plain JSON-like records emitted by the trusted adapter. JavaScript has no standard, trap-free way to identify an arbitrary Proxy; inspecting a Proxy can execute its traps. A Proxy that changes a signed proof field is rejected when the copied value no longer matches the separately authenticated receipt, but callers must not pass arbitrary application objects or Proxy wrappers across this boundary.

Likewise, `kind` is a verifier-registry key, not an arbitrary predicate or code expression. A trusted registry must map the key to a safe, deterministic verifier appropriate to the domain. For a factual claim, the factual claim verifier and evidence provenance remain separate from operational tool success.

## Validation

Run:

```bash
npm run test:goal-proof:logic
npm run test:goal-proof:browser
```

The deterministic logic suite covers:
- Empty, duplicate, malformed, tampered, and untrusted goal specs.
- Unauthorized verifier, disjoint issuer-role enforcement, untrusted condition-verifier rejection, receipt replay, payload substitution, wrong goal revision, unknown conditions, and invalid timestamps.
- Single and multi-condition conjunctive proof requirements.
- Quorum across independent verifier IDs; duplicate same-issuer observations do not inflate quorum.
- Satisfied, contradicted, stale, refreshed, conflicting, partially verified, and out-of-order states.
- Accessor-bearing payloads (without getter execution), receipt-bound rejection of descriptor-tampering Proxy payloads, private state, immutable snapshots, and bounded input/history capacity.
- A deterministic 250-goal generated matrix with one to six postconditions per goal; completion is allowed only for goals where every condition is fresh and has its configured quorum.

The browser harness imports the committed module over HTTP in headless Chromium and tests the essential proof-state transitions. CI additionally runs TypeScript validation, the production build/structural audit, and uploads machine-readable evidence.

These are synthetic mechanism tests. They do not prove that a live task's postcondition is correctly specified, that configured verifier IDs belong to genuinely independent actors, that a real-world claim is true, or that end-to-end agent behavior improves.

## Required next integration phase

Before this is used by GoalManager:
1. Extend the goal schema to carry a verifier-approved, versioned postcondition set; the natural-language goal description alone is not sufficient.
2. Build a deterministic verifier registry for safe postcondition types (file hash, expected file tree, API state, artifact validation, or explicit human approval). Do not let an LLM directly issue proof receipts.
3. Build the trusted issuer/signature layer and durable, append-only proof persistence with crash recovery and revocation semantics.
4. Remove the fixed `0.35` progress increment and the automatic completion shortcut based on `0.85` or empty task queue.
5. Require `completionAllowed === true` from the proof gate, plus existing subgoal/dependency checks, before GoalManager runs any completion side effects.
6. Run an end-to-end browser shadow/A-B test. In shadow mode, compare current completions with independently checked postconditions without blocking live behavior. Measure false completion rate, proof coverage, stale rate, verifier disagreement, completion latency, and abandoned-but-actually-completed goals.
7. Only activate the gate if the shadow evidence demonstrates fewer false completions without unacceptable delays or false blocks.

No production code is changed in this experiment.
