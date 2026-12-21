# Experiments and regression tests

This directory contains developer tests and a small set of reproducible browser experiments. It is not imported by the deployed application. Only the deployment audit helpers referenced by `package.json` are executed during a production build.

## Contributor and quality guidance

Follow [CONTRIBUTING.md](../CONTRIBUTING.md), the [development quality gates](../docs/DEVELOPMENT_QUALITY_GATES.md), the [dialogue/Q&A validation matrix](../docs/QA_VALIDATION_MATRIX.md), and the [cognitive regression defense](../docs/COGNITIVE_REGRESSION_DEFENSE.md). They define the change tiers, evidence expectations, merge blockers, and real-dialogue acceptance criteria.

The versioned [cognitive red-team fixture pack and coverage map](./COGNITIVE_RED_TEAM_COVERAGE.md) document which deterministic trust, provenance, action, and task-ownership contracts are executable today and which cognitive defenses remain gaps. The runner is included automatically by `npm run test:unit`.

## Routine validation

```bash
npm ci
npm run test:unit
npm run test:logic-benchmarks
npm run audit:pages
npm run lint
npm run build
```

`npm run test:unit` discovers every `*.test.mjs` file in this directory and runs the files sequentially, with per-test timeouts and forced process exit. The app's production health monitor is separate and passive; developer test fixtures do not run inside the cognitive loop.

## Reference experiment 1: provenance quarantine and live cognitive feed

`provenance_quarantine_live_feed_ab.mjs` is the reference example for an end-to-end live-feed experiment. It launches the real application in Chromium, captures system logs and cognitive metric trajectories, and checks that system telemetry does not contaminate durable user knowledge.

Its retained report is `artifacts/flywheel/provenance-quarantine-ab.json`. That historical run records 10/10 promotion gates passing; it is a reproducible method example, not a claim that the current main branch has repeated the result.

Run locally after installing Playwright and Chromium:

```bash
npm install --no-save --package-lock=false playwright@1.65.1
npx playwright install chromium
npm run dev
```

In a second terminal:

```bash
node experiments/provenance_quarantine_live_feed_ab.mjs
```

## Reference experiment 2: graph-scan fairness A/B

`selector_graph_scan_fairness_browser_ab.mjs` is the reference example for a focused source-module A/B test. It compares a pinned baseline with a candidate implementation, isolates Map and Set scan paths, checks stable-tail starvation, exercises mutations, enforces a per-call scan budget, and records explicit limitations.

Its retained report is `artifacts/selector/graph-scan-fairness-browser-ab.json`. That historical run records all seven gates passing. The helper is included in the manually dispatched workflow `.github/workflows/fact-locator-pairing.yml`.

For both examples, use immutable baseline commits, alternate baseline/candidate order, record browser errors and exact acceptance gates, and inspect measurements rather than relying only on a green status.

## Browser and production workflows

The repository has one sequential deterministic PR gate, multiple path-filtered production Chromium/integration workflows, a main-branch production Pages/cognitive audit, and a manual-only resource-intensive A/B reference workflow. The complete current workflow list, trigger scope, and responsibilities are maintained in [CI signal efficiency](../docs/CI_SIGNAL_EFFICIENCY.md). Always inspect the changed-file list and confirm the relevant path-filtered workflow actually ran; a workflow that did not trigger is not a pass.

The long async lifecycle soak helper `async_execution_lifecycle_soak.mjs` and live graph stall harness `gw_stall_gating_live_ab.mjs` are retained as optional investigation tools, not automatic CI triggers.

## Promotion rule

Do not promote a candidate merely because a script exits successfully. Require exact functional gates, zero unexplained browser errors, no material regression, a documented test boundary, and evidence that the measured candidate is the same code being proposed for merge. When a result is mixed or a harness is invalid, fix the experiment first and preserve the original failure in Git history.
