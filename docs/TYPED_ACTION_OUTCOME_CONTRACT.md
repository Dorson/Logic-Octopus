# Typed Action Outcome Contract

**Status:** isolated research prototype; not wired into ActionStreamEngine, ToolForge, goal completion, reinforcement updates, or factual verification.

## Problem observed in the current action path

The current ActionStreamEngine calls `ToolForge.use(task.tool, task.args || "")` without enabling transactional mode. ToolForge therefore returns its normalized result string on the ordinary success path, or a `Fault: ...` string on its ordinary failure path. The ActionStreamEngine then applies substring checks for `Error:`, `Failed to`, `Fault:`, `File not found`, and `unknown`.

The live boundary does not currently receive ToolForge's optional transactional object (`{ result, rollback, error }`), so this experiment does **not** claim that the current ActionStream call site is already dropping an available `error: true` field. The structured-object cases in this prototype are future-adapter compatibility tests, and are excluded from baseline comparison counts. Current string fixtures test the actual production heuristic and its risk of misclassifying normal text that happens to contain one of the marker phrases.

The same boolean is then used for action statistics and the empirical transition model. In addition, the current action path adds a fixed `0.35` progress increment for any result it considers successful. Even an empty returned string is not a verified goal postcondition, so this is a direct conflation of execution return with goal progress.

There is a second, downstream completion shortcut: when the progress counter reaches `0.85` or no queued tasks remain, ActionStreamEngine calls `goalManager.completeGoal(currentGoal.sdr, true)`. GoalManager can match that exact SDR object and remove the active goal after checking for active subgoals; it does not receive a verified goal-specific postcondition proof in this path. This prototype does not change that behavior. It makes the missing proof boundary explicit so a follow-on Goal Completion Proof Gate can be designed and tested before any production change.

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

ToolForge's transactional response includes fields such as `result`, `rollback`, and sometimes `error`, but ActionStreamEngine does not currently request that mode. The candidate understands both the live string contract and optional structured metadata for a future adapter; it does not infer a goal postcondition.

The future adapter should preserve ToolForge's structured response before serializing it for the user interface. The typed execution record should update operational telemetry only. A future adapter may opt into ToolForge's structured transactional response so explicit execution flags are preserved, but that is not the current ActionStream call shape. A separate verifier should assess a goal-specific postcondition, ideally with pre-state, target condition, post-state, and independently checkable evidence. Factual claims require the claim-level verifier described by the epistemic evidence architecture; operational success is never a substitute.

## Deterministic benchmark

Run:

```bash
npm run test:action-outcome:logic
npm run test:action-outcome:browser
```

The logic benchmark compares the current main-branch string heuristic with the isolated contract over a fixture matrix including:

- Current live ToolForge string results containing normal explanatory text that mentions `unknown`, `Error:`, `Failed to`, or `File not found`.
- Future typed-adapter cases with transactional `error: true` and innocuous result text (excluded from current-baseline rate calculations).
- Explicit `success: false` and `status: error`.
- Contradictory success/error flags and unsupported status values.
- Natural-language content mentioning `unknown`, `Error:`, or `File not found`.
- Empty-string results and future typed-adapter null/zero/false payloads.
- Thrown and timed-out execution.
- Getter/accessor payloads and throwing Proxy traps.
- Field insertion-order permutations and a generated flag/result matrix.

It compares only actual string responses against the current ActionStream heuristic. The benchmark separately exercises structured future-adapter shapes, but does not include them in the current production baseline rates. Fixture labels are contract cases, not a population-wide real-world error rate.

The real Chromium harness imports the committed module over HTTP and exercises the same critical distinctions. GitHub Actions also runs type-checking, the production build, and uploads JSON evidence.

## Promotion requirements

This prototype does not modify production. Before integration:

1. Decide whether ActionStream should adopt ToolForge transactional mode or an explicit typed wrapper; preserve any structured execution metadata before UI string normalization.
2. Replace the substring heuristic with the typed execution adapter and update operational action metrics from its execution disposition.
3. Remove the fixed progress increment and the automatic completion shortcut. Progress should remain unchanged until a goal-specific postcondition verifier returns an authenticated assessment; `completeGoal(..., true)` must not be used as proof of achievement.
4. Keep operational failure, internal reasoning support, and externally corroborated factual truth as distinct typed records with separate issuers and audit trails.
5. A/B test existing ActionStream behavior against the candidate using both synthetic edge cases and real browser tool workflows. Measure false-positive success, false-negative failure, retry loops, goal completion accuracy, and latency.
6. Only integrate if the candidate reduces classification errors without increasing false blocks, retry storms, or false goal completions.

The current EpistemicEvidenceLedger deliberately stores unverified source observations and has receipt issuance disabled. This action contract does not bypass that boundary and does not create factual validation receipts.
