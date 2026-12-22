# CI signal efficiency and test reliability

## Current workflow topology

The repository currently has **eleven workflow definitions**. Their triggers are intentionally different; not every workflow runs for every pull request.

### Pull-request workflows (path-filtered)

1. **Sequential PR quality gate** (`.github/workflows/pr-quality-gate.yml`): one sequential job runs `npm run test:unit`, `npm run test:logic-benchmarks`, `npm run audit:pages`, `npm run lint`, and `npm run build`. It triggers for relevant application, package, deployment, experiment, and workflow paths.
2. **Durable VFS memory lifecycle browser verification** (`episodic-archive-durability.yml`): relevant episodic-memory, VFS, condensation, reflection, and thought-chain changes. It exercises real storage and dialogue/cognitive output, followed by a five-minute pinned base/candidate reflection comparison.
3. **Epistemic evidence dashboard browser verification** (`epistemic-dashboard-browser.yml`): targeted dashboard/UI changes, tested in production Chromium.
4. **Lattice global top-K browser verification** (`lattice-topk-browser.yml`): targeted Lattice selection/UI changes, compared on exact PR-base and PR-head production builds.
5. **Proactive action admission backoff browser verification** (`proactive-action-backoff-browser.yml`): targeted action/goal-admission changes, compared on pinned production builds.
6. **Structured memory typed locator browser verification** (`structured-memory-locator-browser.yml`): targeted structured-memory and qualifier changes, compared on pinned production builds.
7. **Swarm dashboard wiring browser verification** (`swarm-dashboard-browser.yml`): targeted Swarm/Process Monitor changes, exercised in production Chromium.
8. **Primary selector task-context diagnostic** (`selector-task-context-diagnostic.yml`): targeted PR Chromium diagnostic when selector, UserTaskLedger, GoalManager, thought-chain call path, or its harness changes. It exercises real selector scoring and task ownership in a deterministic fixture. A passing result means the current gap was reproduced; it is not evidence that a production correction has been integrated.

### Main-branch and manual workflows

9. **Production Pages browser and cognitive audit** (`logic-octopus-production-browser.yml`): runs on relevant pushes to `main` and by manual dispatch. It validates the production bundle, Pages deployment/assets, browser smoke behavior, and a read-only live cognitive-feed audit.
10. **Sequential selector/fact-locator A/B reference suite** (`fact-locator-pairing.yml`): manual-only, resource-intensive browser experiments and dependency-parity checks. It is a reference/investigation workflow, not an automatic check for every PR.
11. **Repeated cognitive capability profile A/A and A/B** (`cognitive-capability-profile.yml`): manual-only, resource-intensive twelve-session production-build experiment (six matched pairs). It counterbalances baseline/candidate preview ports: each arm runs three pairs on port 4173 and three on port 4174. Exact baseline/candidate SHAs and cognitive test modes must be pinned; execute it from a dedicated test branch, never from `main`.

Path filters are deliberate efficiency controls, but they create an obligation to inspect the changed-file list and ensure the relevant workflow actually triggered. A missing workflow is not a pass. When a source change adds a new path or subsystem, update the corresponding path filters and verify the workflow on a PR that touches those paths.

The workflow files are authoritative for exact trigger paths and commands. This summary must be refreshed whenever workflows are added, removed, or repurposed.

## Isolated execution rule for long cognitive profiles

The repeated cognitive capability profile is manual-only on the default branch. Do not start a resource-intensive or stochastic multi-minute cognitive profile against `main`. Use a dedicated temporary `test/` branch with immutable baseline and candidate SHAs, identical lockfile hashes, fixed workload/settings, and an artifact upload that retains every trial report and comparator output.

When manual dispatch is unavailable or unreliable, add a narrowly branch-scoped `push` trigger only on that temporary execution branch. Pin the SHAs and test-mode inputs in the temporary branch workflow. Never merge that trigger into `main` or the PR under evaluation. Run one profile at a time; do not dispatch duplicate runs or poll continuously. Once the run has completed, inspect all reports and `comparison.json`, record the evidence on the relevant issue/PR, and only then remove the temporary execution branch.

The completed balanced profile (six matched pairs, twelve five-minute observations) is retained as harness evidence. A comparator `PASS` means no measured material regression was found within that workload; it does not demonstrate a cognitive improvement. See [the cognitive red-team coverage map](../experiments/COGNITIVE_RED_TEAM_COVERAGE.md) for the actual result and limitations.

## Standard local gate

Use Node.js 22 and these commands from a clean checkout:

```bash
npm ci
npm run test:unit
npm run test:logic-benchmarks
npm run audit:pages
npm run lint
npm run build
```

The PR gate runs these sequentially to conserve runners and make failures attributable. The `build` script includes the Vite distribution audit. Use focused tests during iteration; run the full gate before merge.

## Operational rule for Actions

Give each run an expected completion window based on its workload. Set one reminder for the check, do other useful work while it runs, and inspect the result once after the reminder plus a small buffer. If the run remains active, set another suitable check. Do not poll continuously or start duplicate runs before diagnosing the previous one.

Concurrency groups cancel only superseded runs of the same workflow/PR where configured. The PR gate has one job and executes its checks sequentially, avoiding simultaneous copies of the same lint/build/test work.

## Failure taxonomy

1. **Candidate defect:** tested behavior violates the intended contract. Keep the failing fixture, fix the candidate, and rerun the same gate.
2. **Harness or fixture defect:** the test cannot validly distinguish correct behavior. Preserve the original failure, prove the faulty assumption with an independent oracle or exact-base comparison, repair the harness, and rerun it. Do not suppress the guardrail.
3. **Execution/infrastructure defect:** a server, browser, or workflow step fails to terminate or produces an infrastructure error. Preserve logs, add a bounded timeout and phase-labelled report, and rerun.
4. **Superseded run:** a newer commit makes the result obsolete. Do not count it as evidence for the latest PR head.
5. **Expected negative control:** a pinned historical baseline is deliberately known to fail. Keep its result separate from the candidate's result; do not expect current main to reproduce a defect that has already been fixed.

An unexplained red check, candidate failure, cancelled relevant check, or missing report blocks the normal merge path. Any exceptional waiver must be explicit in the PR with evidence, residual risk, a follow-up issue, and maintainer sign-off. See [Development, testing and merge quality gates](./DEVELOPMENT_QUALITY_GATES.md).

## Evidence retention

Routine CI output should be uploaded as workflow artifacts with short retention rather than committed to `artifacts/` on every run. Retain committed reports only when they demonstrate a reproducible method or acceptance contract. Every experimental report should identify the exact source SHA(s), workload, checks, measurements, errors/dropped events, and limitations.

The repository retains high-quality experiment reports as examples. See [Experiments and regression tests](../experiments/README.md).

## What this structure does not claim

- A passing harness is not proof of consciousness, general intelligence, or universal liveness.
- A green test suite covers only the encoded contracts and scenarios.
- Deterministic tests, browser/integration tests, pinned A/B experiments, and post-merge production audits answer different questions; none replaces the others.
- Path-triggered workflows do not prove that branch protection requires their results. Verify repository protection settings separately and never assume a check is required merely because it exists.
