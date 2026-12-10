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
