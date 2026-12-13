# Typed Action Outcome Contract

**Status:** the typed classifier is connected to ActionStreamEngine in shadow-only mode. It records bounded runtime comparisons but does not govern action success, goal progress, goal completion, reinforcement updates, or factual verification.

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

## Shadow-only runtime observation

ActionStreamEngine now classifies the raw ToolForge return (or the explicit invocation throw/timeout boundary) and stores a bounded in-memory comparison against the legacy substring heuristic. The production `success` boolean, action-stat updates, empirical transition learning, prerequisite routing, fixed progress increment, and goal-completion shortcut remain unchanged in this experiment.

The comparison is deliberately narrow: it checks whether the old heuristic's success boolean agrees with `invocationReturned`. A disagreement is a classification mismatch, **not** proof that the tool operation succeeded or that a goal postcondition was achieved. `RETURNED_EMPTY` counts as an invocation return but carries no proof of task progress. The telemetry stores aggregate disposition counts and only the most recent 12 tool names/outcome labels; it does not persist arguments or result text. `getActionOutcomeShadowSnapshot()` exposes a frozen snapshot for diagnostics.

The live profile helper includes this snapshot in its JSON output. A zero sample count means no ActionStream invocation was observed in that test window; it is not evidence that the classifier is correct or that the system is error-free.

### Scheduler latch setup guard

The execution latch is now raised only after local state declarations and timing initialization. Context-SDR lookup/cloning and the initial action-feed event run inside the same `try/finally` as tool execution, so an exception during setup cannot leave `_isExecutingStream` permanently true. The shadow test script extracts the actual `executeActionStream` method from the source AST, injects a one-time context-lookup exception, verifies the latch is cleared and no tool is called, then verifies a subsequent method invocation succeeds.

This is a defensive scheduler-recovery regression, not evidence that this path caused the previously observed cognitive-feed freezes. A real application trace is still required to establish whether setup exceptions occur naturally and how often.

### Post-tool persistence wait boundary

Tool execution has an 8-second bound, but ActionStream also awaits goal-artifact persistence and goal completion after the tool returns. Those paths can reach `VFS.read()` for evicted files. The IndexedDB read adapter now handles request errors and transaction aborts and aborts/rejects a read that does not settle within 8 seconds (`VFS_INDEXEDDB_READ_TIMEOUT`). The caller's per-path lock is released through the existing `finally` path when the read rejects.

The deterministic `npm run test:vfs-idb-read-watchdog` regression covers the evicted-file read path and the startup metadata cursor scan. The single-record read has an 8-second deadline. The metadata scan uses an 8-second *no-progress* watchdog that resets on each cursor result, then resolves only after cursor exhaustion and transaction completion; this avoids aborting a large but active inventory scan. Tests cover memory fallback, normal completion, request errors, transaction abort, stalled reads/cursors, late events, incomplete cursor completion, release of the real VFS per-path lock after a timed-out append, and successful retry on the same path. These read guards bound two startup/action paths; they do not place a universal deadline on all IndexedDB operations or prove that every post-tool await is bounded.

The VFS save queue awaits `VFS_IDB.writeMany()` for writes and `VFS_IDB.delete()` for removed paths. Both readwrite transaction paths now use an 8-second no-progress watchdog, reset by their request success event, and handle transaction aborts. A stalled transaction is aborted and rejected so `VFS.save()` can restore dirty paths in its existing catch path and let the serialized queue continue. `npm run test:vfs-idb-write-watchdog` extracts the production `VFS.save()` method and verifies dirty-path restoration plus a successful subsequent fallback save for both bulk writes and deletes. The fake IndexedDB test does not measure real storage performance or bound every remaining IndexedDB path.
### Fail-closed VFS initialization

A metadata scan failure is not an empty workspace. `getAllMetadata()` now rejects transaction-creation failures rather than returning an empty list. `VFS.load()` records failure, and `VFS.init()` aborts default-file seeding if persisted metadata could not be loaded. A mutation guard also blocks write, append, delete, queued save, and strict commit operations until a later successful load clears the failure state. This prevents other subsystems from writing defaults or fresh state over paths that may still exist in IndexedDB but were not visible during the failed scan.

`npm run test:vfs-init-failure-guard` executes the production VFS initialization/load/mutator methods extracted from source. It injects an IndexedDB metadata setup failure, verifies no default seeding or mutation occurs, confirms the old in-memory fallback record is preserved, and checks that a successful reload clears the guard. It also confirms a genuinely empty successful load still creates defaults.


### Run the passive real-runtime trace

Start the candidate branch in one terminal:

```bash
git fetch origin
git switch experiment/action-outcome-shadow-runtime-20261213
npm ci --no-audit --no-fund
npm run dev
```

In a second terminal:

```bash
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium
ACTION_OUTCOME_LIVE_OBSERVE_MS=90000 npm run trace:action-outcome:live
```

Attach `artifacts/action-outcome/action-outcome-live-trace.json` for review. The passive trace is intentionally separate from the broader profile helper because it does not run synthetic contradiction fixtures or send dialogue prompts before observation. Increase the observation window to 180000 or 300000 ms only when 90 seconds records no tool executions but the scheduler is demonstrably running.

For a cleaner sample, use `npm run trace:action-outcome:live`. This launches Chromium against the real application and passively observes the autonomous scheduler for 90 seconds by default (configurable up to five minutes). It does not submit prompts, inject goals, enqueue tasks, invoke tools, or fabricate outcomes. The JSON report records scheduler run/error counts, ActionStream execution totals, typed shadow samples, recent action labels, pause/visibility state, feed excerpts, browser errors and periodic runtime snapshots. It writes `artifacts/action-outcome/action-outcome-live-trace.json`. The run reports `INSUFFICIENT_SAMPLE` when no new execution is observed; that is a diagnostic result, not a passing correctness claim.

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
npm run test:action-outcome:shadow
npm run trace:action-outcome:live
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

Shadow capture is now wired, but it does not change action behavior. The next gate is to run the live profile helper in a real browser session and inspect whether naturally occurring tool outputs produce mismatches. Before promoting any behavioral change:

1. Collect a representative trace of real ActionStream returns; distinguish natural actions from tests or direct probes, and treat zero observed actions as insufficient evidence.
2. Decide whether ActionStream should adopt ToolForge transactional mode or an explicit typed wrapper; preserve structured execution metadata before UI string normalization.
3. Replace the substring heuristic only after paired real-tool traces show fewer misclassifications without unacceptable false blocks, retries, or latency.
4. Remove the fixed progress increment and automatic completion shortcut only after goal-specific postcondition verifiers and authenticated proof receipts are integrated; `completeGoal(..., true)` must not be treated as proof of achievement.
5. Keep operational execution, goal progress, and factual truth as distinct typed records with separate policies and audit trails.

The current EpistemicEvidenceLedger deliberately stores unverified source observations and has receipt issuance disabled. This action contract does not bypass that boundary and does not create factual validation receipts.

### Strict IndexedDB commit and read-back deadlines

The strict durability path is bounded separately from the ordinary save queue. `VFS_IDB.write()` now has an 8-second no-progress watchdog. `commitManyToIndexedDB()` resets an 8-second idle watchdog on each successful put request and aborts/rejects a stalled atomic transaction without falling back to `memStore`. `readCommittedFromIndexedDB()` bounds both the request and the subsequent transaction-completion boundary, and rejects a transaction that completes without a read result.

`npm run test:vfs-idb-strict-commit` covers direct-write fallback/success/timeout, strict batch commit success/timeout, strict read-back completion/timeout/incomplete-result, and the production `VFS.commitPathsToIndexedDB()` orchestration. The integration checks that commit or read-back failure restores dirty paths, releases acquired path locks, and clears `_isSaving`; the success control clears dirty state only after verified read-back.

These are deterministic fake-IndexedDB tests, not a browser durability or storage-performance benchmark. They do not prove power-loss durability or bound every IndexedDB call in the application.
