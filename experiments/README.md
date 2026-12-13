# Evidence-based browser experiments

This folder contains isolated helpers for testing candidate changes before they are promoted to `main`.

## IndexedDB read watchdog regression

`vfs_idb_read_watchdog_logic_bench.mjs` deterministically tests the IndexedDB single-record read and startup metadata cursor scan. It extracts the production `VFS._acquireLock()`, `VFS.read()` and `VFS.append()` methods from the source AST to verify that a timed-out evicted-file read releases the append lock and a retry on that path succeeds. Metadata cursor tests verify a progress-sensitive 8-second idle watchdog, cursor exhaustion plus transaction completion, abort/error handling, and late-event suppression. The test uses a fake IndexedDB boundary; it is not a real browser storage benchmark.

## IndexedDB bulk-write and delete watchdog regression

`vfs_idb_write_watchdog_logic_bench.mjs` tests `VFS_IDB.writeMany()` and `VFS_IDB.delete()` transactions and extracts the production `VFS.save()` method. It verifies request-progress watchdog resets, transaction completion/abort, timeout abortion, late-event suppression, preservation of the existing memory fallback, restoration of dirty paths after failed writes/deletes, and successful processing of the serialized save queue on the next attempt. This uses fake IndexedDB transactions and is not a real browser storage benchmark.

Run with:

```bash
npm run test:vfs-idb-write-watchdog
```


## Fail-closed VFS initialization guard

`vfs_initialization_failure_guard_logic_bench.mjs` extracts the production VFS initialization, load, and mutation-guard methods from the source AST. It injects an IndexedDB metadata setup failure and verifies that the load is not misclassified as an empty workspace, default seeding is skipped, and write/append/delete/save/strict-commit mutations remain blocked until a later successful load. It also checks that a genuinely empty successful load still creates the expected defaults.

Run with:

```bash
npm run test:vfs-init-failure-guard
```

## Passive real ActionStream outcome trace

`action_outcome_live_trace_browser.mjs` opens the actual application in Chromium and passively observes the autonomous scheduler and ActionStreamEngine. It sends no prompts, injects no goals, enqueues no tasks and invokes no tools itself. It records before/after scheduler and action counters, typed shadow dispositions, disagreement deltas, recent action labels, browser errors and periodic runtime snapshots.

The default observation window is 90 seconds. Override with `ACTION_OUTCOME_LIVE_OBSERVE_MS` (30 seconds to 5 minutes). A run with no new action samples is reported as `INSUFFICIENT_SAMPLE`, not a pass.

### Run locally

Terminal 1:

```bash
git fetch origin
git switch experiment/action-outcome-shadow-runtime-20261213
npm ci --no-audit --no-fund
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium
npm run dev
```

Terminal 2:

```bash
ACTION_OUTCOME_LIVE_OBSERVE_MS=90000 npm run trace:action-outcome:live
```

The report is written to `artifacts/action-outcome/action-outcome-live-trace.json`. Share that JSON to review actual natural tool outputs. Do not treat invocation-return disagreements as proof of goal success or failure.


## Swarm duplicate-message A/B benchmark

`swarm_duplicate_dedupe_ab.mjs` serves the baseline and candidate source trees with Vite and runs the actual `PeerSwarm.prototype._handle()` implementation in two Chromium contexts. It imports the application's real `BloomFilter`, uses deterministic PING traces with a fake clock, alternates baseline/candidate order, and writes a JSON report.

The scenarios cover:

- Repeated-message replay and false peer blacklisting.
- A unique-message flood from one peer (rate-limit protection).
- Steady legitimate traffic.
- 2,500 unique peers (large-set acceptance comparison).
- 1,200 unique message-ID pairs (hot-duplicate cache bound).

The report includes medians, accepted-message counts, limiter counts, blacklisting, cache size, browser errors, per-scenario gates, and a final `promotionEligible` result. A green report is necessary but not sufficient: inspect the medians and trade-offs before promoting a change.

### Run locally

From the candidate checkout:

```bash
npm ci --no-audit --no-fund
npm run audit:pages
npm run build

# Playwright is intentionally optional and is not added to application dependencies.
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium

# Use an immutable baseline commit, not a moving branch name.
BASELINE_SHA=<BASELINE_COMMIT_SHA>
git worktree add ../Logic-Octopus-baseline "$BASELINE_SHA"
ln -s "$(pwd)/node_modules" ../Logic-Octopus-baseline/node_modules

BASELINE_ROOT=../Logic-Octopus-baseline \
BASELINE_SHA="$BASELINE_SHA" \
SWARM_AB_SAMPLES=7 \
node experiments/swarm_duplicate_dedupe_ab.mjs
```

The report is written to `artifacts/swarm-duplicate-dedupe-ab.json`. The helper removes its temporary harness HTML files and shuts down both Vite servers when it exits. When finished with the baseline checkout:

```bash
git worktree remove ../Logic-Octopus-baseline
```

A candidate should only be merged when the functional gates pass, no material workload regresses, and repeated paired runs confirm the result. If the evidence is mixed, keep the change on its experiment branch and refine or discard it.


## Action tool-grounding A/B benchmark

`action_tool_grounding_browser_ab.mjs` serves an immutable baseline checkout and a candidate checkout with Vite, then runs the real `ActionStreamEngine.groundGoalToAction()` method in Chromium. It registers the real filesystem, math, web, diagnostics and swarm tool definitions to use production names and descriptions.

The benchmark deliberately holds the semantic retriever shortlist constant between baseline and candidate. This isolates final tool reranking: it tests whether the grounding stage chooses the right operation from the same retrieved candidates. It does **not** measure LSH candidate recall or execute live external tools.

Each sample covers:

- Nine semantic-fallback tasks across web search/fetch, math, environment, diagnostics, VFS search, memory recall/record and swarm consensus.
- Ten natural-language intent paraphrases: five VFS note/document writes and five UI/DOM inspections.
- Three direct-invocation controls for file read, calculation and web search.

Seven paired samples alternate baseline/candidate order. The JSON report includes exact tool-selection accuracy, incorrect `fs_read` selections, per-intent accuracy, direct-route accuracy, p50/p95 grounding latency, browser errors and functional promotion gates.

### Run locally

From the candidate checkout:

```bash
npm ci --no-audit --no-fund
npm run audit:pages
npm run build

# Playwright is optional and is not added to application dependencies.
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium

# Use the immutable main commit from before the experiment.
BASELINE_SHA=387d38bd695217a2f18b3e1ec6771ccd023f1484
git worktree add ../Logic-Octopus-baseline "$BASELINE_SHA"
ln -s "$(pwd)/node_modules" ../Logic-Octopus-baseline/node_modules

BASELINE_ROOT=../Logic-Octopus-baseline \
BASELINE_SHA="$BASELINE_SHA" \
TOOL_GROUNDING_SAMPLES=7 \
node experiments/action_tool_grounding_browser_ab.mjs
```

The report is written to `artifacts/tool-grounding/action-tool-grounding-ab.json`. The helper creates/removes its temporary harness pages and terminates both Vite servers. Remove the baseline worktree when finished:

```bash
git worktree remove ../Logic-Octopus-baseline
```

Promote a routing change only when repeated runs show improved exact tool selection, preserve explicit routes, and keep the added selection cost acceptably low. When a benchmark fixes one task family but breaks another, retain the experiment on its branch and refine it before merging.

## Temporary selected-inquiry SDR ownership A/B benchmark

`temporary_inquiry_sdr_ownership_browser_ab.mjs` serves an immutable baseline checkout and a candidate checkout with Vite, then runs the actual production `AutonomousThoughtSelector`, `FocusedThoughtChainEngine.stepContinuousThoughtLoop()` and `SDR` pool modules in Chromium.

The helper wraps the real `SDR.acquire()` and `SDR.release()` to count pool traffic, then records pool occupancy and new backing allocations separately. The production pool begins with 2,048 preallocated SDRs, so an acquire from the pool is not itself a new backing allocation. The default stress run performs 2,100 selected temporary-inquiry cycles per build, plus an intentional execution exception and a caller-owned SDR control. Seven paired samples alternate baseline/candidate order.

Promotion gates require the baseline to show no release/recycling, the candidate to recycle selected temporary SDRs, release on the error path, leave caller-owned SDRs untouched, clear the selector's stale pooled-object alias, reset the pondering lock and produce zero browser page errors.

### Run locally

From the candidate checkout:

```bash
npm ci --no-audit --no-fund
npm run audit:pages
npm run lint
npm run build

# Playwright is optional and is not added to application dependencies.
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium

BASELINE_SHA=c04cb76f3cb91ed0690a2a191fd68c35ab0f0de3
git worktree add ../Logic-Octopus-baseline "$BASELINE_SHA"
ln -s "$(pwd)/node_modules" ../Logic-Octopus-baseline/node_modules

BASELINE_ROOT=../Logic-Octopus-baseline \\
BASELINE_SHA="$BASELINE_SHA" \\
TEMP_INQUIRY_SDR_SAMPLES=7 \\
TEMP_INQUIRY_SDR_ITERATIONS=2100 \\
node experiments/temporary_inquiry_sdr_ownership_browser_ab.mjs
```

The report is written to `artifacts/memory/temporary-inquiry-sdr-browser-ab.json`. Remove the baseline worktree after testing:

```bash
git worktree remove ../Logic-Octopus-baseline
```

Promote only if the real pool counters show that temporary selected SDRs are returned on both normal and exceptional execution, while caller-owned SDRs remain untouched.

## Graph inquiry scan fairness A/B benchmark

`selector_graph_scan_fairness_browser_ab.mjs` serves an immutable baseline checkout and a candidate checkout with Vite, then runs the actual production `AutonomousThoughtSelector.gatherCandidateInquiries()` in Chromium.

The fixture creates 120 graph nodes in insertion order. The first 119 are stable and ineligible; the final node has low belief and high curiosity. Six consecutive selector calls use the same graph. The test runs both the Map fallback path and the active-node Set path, with seven sequential paired samples and alternating build order.

The baseline must fail to reach the final node because it restarts at the first 40 entries each call. The candidate must reach it on call three while preserving a maximum 40-node scan budget per call, retaining only its source reference and iterator, and producing no browser errors. The test also statically checks that the baseline and candidate contain the expected source implementations.

This test isolates graph candidate sourcing; other candidate generators are disabled. It covers both stable-tail fairness and mutations during native Map/Set iteration (deleting unseen entries and appending an eligible tail), source-object replacement, and cursor cleanup in destroy(). It does not claim to model every possible concurrent application mutation schedule. Candidate lint/type-check and production build are still required.

### Run locally

From the candidate checkout:

```bash
npm ci --no-audit --no-fund
npm run audit:pages
npm run lint
npm run build

# Playwright is optional and is not added to application dependencies.
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium

BASELINE_SHA=0d2b8782fdb5c546b619e39fdb481c7818f3baaa
git worktree add ../Logic-Octopus-baseline "$BASELINE_SHA"
ln -s "$(pwd)/node_modules" ../Logic-Octopus-baseline/node_modules

BASELINE_ROOT=../Logic-Octopus-baseline \\
BASELINE_SHA="$BASELINE_SHA" \\
GRAPH_SCAN_AB_SAMPLES=7 \\
node experiments/selector_graph_scan_fairness_browser_ab.mjs
```

The report is written to `artifacts/selector/graph-scan-fairness-browser-ab.json`. Remove the baseline worktree after testing:

```bash
git worktree remove ../Logic-Octopus-baseline
```

Promote only if the baseline reproduces starvation and the candidate reaches the tail within the same bounded scan budget on both Map and Set paths.

## Autonomous thought-selector validation-yield A/B benchmark

`autonomous_thought_selector_yield_browser_ab.mjs` serves an immutable baseline checkout and the candidate checkout with Vite, then runs the actual `AutonomousThoughtSelector` implementation in Chromium.

The probe gives two otherwise identical inquiry candidates different history types, records twenty caller-claimed `PROVEN` outcomes without evidence-ledger receipts for one type, and checks whether those unverified attempts distort the next selection. Authenticated `PROVEN`, `VERIFIED`, `REVISED`, `TENSION_RESOLVED` and `DISPROVEN` receipts are accepted-outcome controls. A mismatched caller label versus receipt status checks that the authenticated receipt is authoritative; an authenticated unsupported status must remain unverified. It also checks finite scores, bounded history, browser errors and reports median evaluation time. Seven paired samples alternate baseline/candidate order.

The promotion gates require the baseline to reproduce the unverified-attempt penalty, the candidate to remove that penalty, and authenticated positive/negative evidence to continue affecting empirical yield. A timing result is reported but is not a correctness gate because this is a small selector workload.

### Run locally

From the candidate checkout:

```bash
npm ci --no-audit --no-fund
npm run audit:pages
npm run lint
npm run build

# Playwright is optional and is not added to application dependencies.
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium

# Pin the pre-change main commit as the immutable A/B baseline.
BASELINE_SHA=a74140dcd0aa447bf69e7ecdb110693381b85e5b
git worktree add ../Logic-Octopus-baseline "$BASELINE_SHA"
ln -s "$(pwd)/node_modules" ../Logic-Octopus-baseline/node_modules

BASELINE_ROOT=../Logic-Octopus-baseline \
BASELINE_SHA="$BASELINE_SHA" \
SELECTOR_AB_SAMPLES=7 \
node experiments/autonomous_thought_selector_yield_browser_ab.mjs
```

The report is written to `artifacts/selector/validation-yield-browser-ab.json`. The helper creates/removes its temporary harness pages and terminates both Vite servers. Remove the baseline worktree when finished:

```bash
git worktree remove ../Logic-Octopus-baseline
```

Do not promote the candidate unless the baseline reproduces the defect and every candidate gate passes. In particular, never accept a result where unverified attempts are silently treated as failed validation, or where caller-supplied status labels affect the empirical counters without an authenticated ledger receipt.

## Sensory-sweep boundedness and cognitive-feed A/B benchmark

`sensory_sweep_bounded_browser_ab.mjs` serves an immutable baseline and candidate checkout with Vite, then runs the actual `registerWebTools()`, `registerLogicTools()`, and `AgentCore._autonomic()` source modules in Chromium.

The probe reproduces the production ToolForge registration order (WebTools before LogicTools), adds 8,000 synthetic VFS paths, and executes the final registered `bit_sensory_sweep` implementation. It measures duplicate registration count, root-list calls, output bytes, and the size of the data returned by the tool.

It then holds the actual ToolForge sensory-sweep promise open while invoking `AgentCore._autonomic()` twelve times at 95% boredom. This checks for overlapping requests, status telemetry being sent to knowledge ingestion, single-flight cleanup, and the 30-second cooldown. The baseline uses a stub ingest sink so the test measures the data and call fan-out without running the full KnowledgeManager chunk processor.

The candidate gates require one registration, no VFS root enumeration, a compact status result, one in-flight request maximum, no telemetry ingestion, lock release after completion, and one permitted retry only after cooldown expiry. Seven paired Chromium samples alternate baseline/candidate order.

### Run locally

From the candidate checkout:

```bash
npm ci --no-audit --no-fund
npm run lint
npm run build
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium

BASELINE_SHA=5d0752ca2271a31639e8622f1eec6321703e82fd
git worktree add ../Logic-Octopus-baseline "$BASELINE_SHA"
ln -s "$(pwd)/node_modules" ../Logic-Octopus-baseline/node_modules

BASELINE_ROOT=../Logic-Octopus-baseline \
BASELINE_SHA="$BASELINE_SHA" \
SENSORY_SWEEP_SAMPLES=7 \
SENSORY_SWEEP_FILES=8000 \
node experiments/sensory_sweep_bounded_browser_ab.mjs
```

The report is written to `artifacts/diagnostics/sensory-sweep-bounded-browser-ab.json`. The helper removes its temporary harness files and terminates both Vite servers. It does not claim that a synthetic 8,000-file VFS is identical to every persisted user workspace; it demonstrates that the candidate no longer creates work proportional to the entire root inventory.

## Thought-chain rumination-signature A/B benchmark

`rumination_signature_contract_browser_ab.mjs` serves an immutable baseline checkout and a candidate checkout with Vite, then runs the actual production `FocusedThoughtChainEngine.applyByproductLearning()` and `AutonomousThoughtSelector` modules in Chromium.

The test records one inquiry through the real thought-chain byproduct path, captures the actual SDR passed by the producer, verifies that the selector stores an independent clone, and confirms that the producer-owned temporary premise SDR is returned to the pool. It then probes four controlled candidates: exact duplicate, paraphrased repeat, natural follow-up that resembles the prior conclusion, and an unrelated inquiry. Seven sequential paired samples alternate baseline/candidate order. The baseline must reproduce the mismatch (premise text paired with conclusion SDR); the candidate must store a premise-derived SDR, penalize the paraphrased repeat, and allow the natural follow-up. Exact-repeat protection, unrelated-query neutrality, bounded visited memory and zero browser page errors remain hard gates.

The harness substitutes deterministic local controls for unrelated cognitive subsystems and does not execute external tools or a full user conversation. Promotion still requires lint/type-check and production build on the candidate branch.

### Run locally

From the candidate checkout:

```bash
npm ci --no-audit --no-fund
npm run audit:pages
npm run lint
npm run build

# Playwright is optional and is not added to application dependencies.
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium

BASELINE_SHA=5d0752ca2271a31639e8622f1eec6321703e82fd
git worktree add ../Logic-Octopus-baseline "$BASELINE_SHA"
ln -s "$(pwd)/node_modules" ../Logic-Octopus-baseline/node_modules

BASELINE_ROOT=../Logic-Octopus-baseline \\
BASELINE_SHA="$BASELINE_SHA" \\
RUMINATION_AB_SAMPLES=7 \\
node experiments/rumination_signature_contract_browser_ab.mjs
```

The report is written to `artifacts/selector/rumination-signature-browser-ab.json`. Remove the baseline worktree after testing:

```bash
git worktree remove ../Logic-Octopus-baseline
```

Do not promote unless the baseline reproduces the mismatch and every candidate gate passes.

## Autonomous thought-selector curiosity-drive A/B benchmark

`autonomous_thought_selector_curiosity_drive_browser_ab.mjs` serves an immutable baseline checkout and a candidate checkout with Vite, then runs the actual production `AutonomousThoughtSelector.evaluateCandidateInquiries()` in Chromium.

The fixture gives two familiar/high-belief target nodes identical text, type and SDRs; only their local curiosity differs. It also checks the agent-wide curiosity fallback and a genuinely unknown low-curiosity control. Seven sequential paired samples alternate baseline/candidate order. The gates require low-curiosity familiar concepts to remain suppressed, high-curiosity familiar concepts to become eligible, and epistemic uncertainty / expected evidence gain to remain unchanged by curiosity. Curiosity changes motivation, not the evidence status.

The candidate adds a bounded 0.25 curiosity-drive score weight. Curiosity now reduces the superficial-association penalty continuously through (1 - curiosityDrive); the 0.75 threshold remains a diagnostic label and does not create a discontinuous score jump. The drive is clamped to [0,1] and never contributes to evidence receipts, truth labels or wisdom. The seven-point boundary sweep uses evenly spaced points around 0.75 and requires monotonic scores with a maximum score slope below 2.5 per unit of curiosity.

### Run locally

From the candidate checkout:

```bash
npm ci --no-audit --no-fund
npm run audit:pages
npm run lint
npm run build

# Playwright is optional and is not added to application dependencies.
npm install --no-save --package-lock=false --no-audit --no-fund playwright@1.65.1
npx playwright install chromium

BASELINE_SHA=3c08f9b305947c3489e792a7a7b358e33f4e72bf
git worktree add ../Logic-Octopus-baseline "$BASELINE_SHA"
ln -s "$(pwd)/node_modules" ../Logic-Octopus-baseline/node_modules

BASELINE_ROOT=../Logic-Octopus-baseline \\
BASELINE_SHA="$BASELINE_SHA" \\
CURIOSITY_DRIVE_SAMPLES=7 \\
node experiments/autonomous_thought_selector_curiosity_drive_browser_ab.mjs
```

The report is written to `artifacts/selector/curiosity-drive-browser-ab.json`. Remove the baseline worktree after testing:

```bash
git worktree remove ../Logic-Octopus-baseline
```

Do not promote unless the baseline reproduces curiosity being ignored, the candidate preserves epistemic uncertainty/evidence metrics while using curiosity for motivation, and the unknown/low-curiosity controls remain correct.

## Strict IndexedDB commit and read-back watchdog regression

`vfs_idb_strict_commit_watchdog_logic_bench.mjs` tests `VFS_IDB.write()`, `commitManyToIndexedDB()` and `readCommittedFromIndexedDB()` with deterministic fake transactions, then extracts the production `VFS.commitPathsToIndexedDB()` and `_acquireLock()` methods. It verifies that a strict commit cannot silently fall back to memory, a read-back is not accepted before transaction completion, and timeouts restore dirty state/release path locks/reset `_isSaving`. The success control clears dirty state only after the committed record is read back and matched.

Run with:

```bash
npm run test:vfs-idb-strict-commit
```
