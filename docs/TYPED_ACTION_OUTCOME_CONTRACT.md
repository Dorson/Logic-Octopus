# Typed Action Outcome Contract

**Status:** isolated research prototype; not wired into ActionStreamEngine, ToolForge, goal completion, reinforcement updates, or factual verification.

## Problem observed in the current action path

The current ActionStreamEngine computes its local success boolean by converting the transactional response to text and checking for a handful of substrings such as `Error:`, `Fault:`, `File not found`, and `unknown`. It does not inspect the transactional `error: true` field that ToolForge emits on some failure paths. This can mark a structured failure as successful and mark normal explanatory text containing one of those words as failed.

The same boolean is then used for action statistics and the empirical transition model. In addition, the current action path adds a fixed `0.35` progress increment for any result it considers successful. A successful tool invocation can therefore be mistaken for goal progress even when the goal's postcondition was not checked.

These are three different questions and must remain separate:

1. **Tool execution:** Did the invocation return, explicitly fail, throw, time out, or produce an ambiguous/conflicting response?
2. **Goal progress:** Did the requested postcondition actually become true, according to a suitable verification check?
3. **Factual truth:** Is a factual claim independently corroborated by trusted evidence?

Only the first question belongs in this contract. The other two stay `UNASSESSED`.

## Contract output

`classifyToolExecution({ response, thrown, timedOut })` returns a frozen record:

- `executionDisposition`: `RETURNED`, `RETURNED_EMPTY`, `FAILED`, `THREW`, `TIMED_OUT`, `CONFLICTED`, or `AMBIGUOUS`.
- `invocationReturned`: true only when the invocation returned, including an empty return. It does not mean the requested operation succeeded.
- `resultPresent`: whether a non-empty result payload was observed.
- `reasonCode`: the narrow reason for the classification.
- `goalProgressStatus`: always `UNASSESSED`.
- `factualTruthStatus`: always `UNASSESSED`.

A contradictory set of flags fails closed as `CONFLICTED`. Unknown status vocabularies, malformed flags, accessor properties, and unrecognized response shapes are not upgraded into success. Timeout and thrown exceptions retain distinct labels.

A text response is considered a failure only when it begins with the explicit `Error:` or `Fault:` marker. Natural-language mentions of those words elsewhere are not treated as machine-readable status metadata.

## Why RETURNED is not SUCCESS

ToolForge's transactional response includes fields such as `result`, `rollback`, and sometimes `error`. The current ActionStreamEngine reads only the text result. This prototype recognizes explicit execution metadata before considering result text, but does not infer a goal postcondition.

The future adapter should preserve ToolForge's structured response before serializing it for the user interface. The typed execution record should update operational telemetry only. A future adapter may opt into ToolForge's structured transactional response so explicit execution flags are preserved, but that is not the current ActionStream call shape. A separate verifier should assess a goal-specific postcondition, ideally with pre-state, target condition, post-state, and independently checkable evidence. Factual claims require the claim-level verifier described by the epistemic evidence architecture; operational success is never a substitute.

## Deterministic benchmark

Run:

```bash
npm run test:action-outcome:logic
npm run test:action-outcome:browser
```

The logic benchmark compares the current main-branch string heuristic with the isolated contract over a fixture matrix including:

- ToolForge transactional `error: true` with innocuous result text.
- Explicit `success: false` and `status: error`.
- Contradictory success/error flags and unsupported status values.
- Natural-language content mentioning `unknown`, `Error:`, or `File not found`.
- Empty, null, undefined, zero, and false result payloads.
- Thrown and timed-out execution.
- Getter/accessor payloads and throwing Proxy traps.
- Field insertion-order permutations and a generated flag/result matrix.

It records where the existing heuristic marks ambiguous or explicitly failed calls as completed, and where it rejects normal textual results. The benchmark labels are synthetic contract fixtures, not a population-wide real-world error rate.

The real Chromium harness imports the committed module over HTTP and exercises the same critical distinctions. GitHub Actions also runs type-checking, the production build, and uploads JSON evidence.

## Promotion requirements

This prototype does not modify production. Before integration:

1. Preserve the structured ToolForge response at the ActionStream boundary; do not throw away the `error` field during normalization.
2. Replace the substring heuristic with the typed execution adapter and update operational action metrics from its execution disposition.
3. Remove the fixed progress increment. Progress should remain unchanged until a goal-specific postcondition verifier returns an authenticated assessment.
4. Keep operational failure, internal reasoning support, and externally corroborated factual truth as distinct typed records with separate issuers and audit trails.
5. A/B test existing ActionStream behavior against the candidate using both synthetic edge cases and real browser tool workflows. Measure false-positive success, false-negative failure, retry loops, goal completion accuracy, and latency.
6. Only integrate if the candidate reduces classification errors without increasing false blocks, retry storms, or false goal completions.

The current EpistemicEvidenceLedger deliberately stores unverified source observations and has receipt issuance disabled. This action contract does not bypass that boundary and does not create factual validation receipts.
