# Evidence-based browser experiments

This folder contains isolated helpers for testing candidate changes before they are promoted to `main`.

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

## Autonomous thought-selector validation-yield A/B benchmark

`autonomous_thought_selector_yield_browser_ab.mjs` serves an immutable baseline checkout and the candidate checkout with Vite, then runs the actual `AutonomousThoughtSelector` implementation in Chromium.

The probe gives two otherwise identical inquiry candidates different history types, records twenty caller-claimed `PROVEN` outcomes without evidence-ledger receipts for one type, and checks whether those unverified attempts distort the next selection. Separate authenticated `PROVEN` and `DISPROVEN` receipts are positive/negative controls. It also checks finite scores, bounded history, browser errors and reports median evaluation time. Seven paired samples alternate baseline/candidate order.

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
BASELINE_SHA=c04cb76f3cb91ed0690a2a191fd68c35ab0f0de3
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
