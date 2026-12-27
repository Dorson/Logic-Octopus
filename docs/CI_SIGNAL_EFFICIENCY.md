# CI signal efficiency and test reliability

## Current workflow topology

The repository currently has **eleven workflow definitions**. Their triggers are intentionally different; not every workflow runs for every pull request.

### Pull-request workflows (path-filtered)

1. **Sequential PR quality gate** (`.github/workflows/pr-quality-gate.yml`): one sequential job runs `npm run test:unit`, `npm run test:logic-benchmarks`, `npm run audit:pages`, `npm run lint`, and `npm run build`. It triggers for relevant application, package, deployment, experiment, and workflow paths.
2. **Durable VFS memory lifecycle browser verification** (`episodic-archive-durability.yml`): relevant episodic-memory, VFS, condensation, reflection, and thought-chain changes. It exercises real storage and dialogue/cognitive output, followed by a five-minute pinned base/candidate reflection comparison.
3. **Affective homeostasis production-browser verification** (`affective-homeostasis-browser.yml`): homeostasis, selector, task-ledger, AgentCore, and thought-chain changes. It builds the production bundle, verifies peer-request denial and authenticated user-task wake, then performs a five-minute read-only idle observation in isolated Chromium.
4. **Epistemic evidence dashboard browser verification** (`epistemic-dashboard-browser.yml`): targeted dashboard/UI changes, tested in production Chromium.
5. **Lattice global top-K browser verification** (`lattice-topk-browser.yml`): targeted Lattice selection/UI changes, compared on exact PR-base and PR-head production builds.
6. **Proactive action admission backoff browser verification** (`proactive-action-backoff-browser.yml`): targeted action/goal-admission changes, compared on pinned production builds.
7. **Structured memory typed locator browser verification** (`structured-memory-locator-browser.yml`): targeted structured-memory and qualifier changes, compared on pinned production builds.
8. **Swarm dashboard wiring browser verification** (`swarm-dashboard-browser.yml`): targeted Swarm/Process Monitor changes, exercised in production Chromium.

### Main-branch and manual workflows

9. **Production Pages browser and cognitive audit** (`logic-octopus-production-browser.yml`): runs on relevant pushes to `main` and by manual dispatch. It validates the production bundle, Pages deployment/assets, browser smoke behavior, and a read-only live cognitive-feed audit.
10. **Sequential selector/fact-locator A/B reference suite** (`fact-locator-pairing.yml`): manual-only, resource-intensive browser experiments and dependency-parity checks. It is a reference/investigation workflow, not an automatic check for every PR.
11. **Repeated cognitive capability profile A/A and A/B** (`cognitive-capability-profile.yml`): manual-only, resource-intensive twelve-session production-build experiment (six matched pairs). It counterbalances baseline/candidate preview ports: each arm runs three pairs on port 4173 and three on port 4174. Exact baseline/candidate SHAs and cognitive test modes must be pinned; execute it from a dedicated test branch, never from `main`.

Path filters are deliberate efficiency controls, but they create an obligation to inspect the changed-file list and ensure the relevant workflow actually triggered. A missing workflow is not a pass. When a source change adds a new path or subsystem, update the corresponding path filters and verify the workflow on a PR that touches those paths.

The workflow files are authoritative for exact trigger paths and commands. This summary must be refreshed whenever workflows are added, removed, or repurposed.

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

## Isolated branch rule for manual and AI-agent workflow runs

`main` is the integration branch, not the execution ref for long-running experiments or autonomous coding-agent Actions runs.

- Create a dedicated branch named `test/<purpose>-YYYYMMDD` from the exact candidate commit being evaluated. Do not select `main` as the run's ref.
- Keep the reusable workflow definition on the default branch when GitHub's manual-dispatch discovery requires it, but explicitly select the dedicated test branch as the execution ref. The workflow file's presence on the default branch does not mean the run must execute against `main`.
- Pin baseline and candidate commit SHAs as explicit workflow inputs or branch-scoped configuration. Checkout those exact SHAs for the application builds; do not rely on an implicit checkout of `main`, a moving branch name, or GitHub's synthetic pull-request merge SHA as the candidate identity.
- If manual dispatch is unavailable or fails, do not retry against `main` and do not broaden triggers. Create a temporary test branch with a narrowly scoped `push` trigger for that exact branch, commit the explicit experiment configuration there, and run once from that branch. Keep this trigger and run-only configuration out of `main`; do not merge them as production workflow behavior.
- For an agent-launched experiment, the agent must report the test branch, triggering commit SHA, pinned baseline/candidate SHAs, run URL, artifact identifiers, and final disposition. One experiment per candidate; avoid duplicate concurrent runs.
- Inspect every report and compare its embedded source SHA to the pinned candidate SHA. Preserve useful artifacts/reports, then delete the temporary execution branch only after the evidence is recorded. Do not merge a test branch merely because its workflow passed.

A workflow-dispatch error is an execution blocker, not permission to fall back to `main`. Diagnose the dispatch and branch ref, or use the isolated branch-scoped push path above.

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
