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

## Autonomous thought-selector contextual-novelty A/B benchmark

`autonomous_thought_selector_contextual_novelty_browser_ab.mjs` serves an immutable baseline checkout and a candidate checkout with Vite, then runs the actual production `AutonomousThoughtSelector` in Chromium.

The probe compares equal-size SDR candidates with exact, high, balanced, weak and zero overlap with the active context. It also checks that an explicitly goal-aligned unrelated candidate can still win, and that absent or all-zero context uses the neutral fallback. Seven sequential paired samples alternate baseline/candidate order. The report includes ranking, finite-score, browser-error and batched selector-cost measures.

The candidate heuristic is deliberately described as a contextual-novelty prioritization proxy, not Shannon mutual information and not evidence validation. Synthetic SDRs isolate the scoring control; this does not replace full conversation or external-tool tests.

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
CONTEXTUAL_NOVELTY_SAMPLES=7 \\
node experiments/autonomous_thought_selector_contextual_novelty_browser_ab.mjs
```

The report is written to `artifacts/selector/contextual-novelty-browser-ab.json`. Remove the baseline worktree after testing:

```bash
git worktree remove ../Logic-Octopus-baseline
```

Promote only if the baseline reproduces the unrelated-candidate ranking, the candidate changes that ranking without defeating explicit goal alignment, and every neutral-context and browser-safety control passes.
