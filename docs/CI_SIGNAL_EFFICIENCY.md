# CI signal efficiency and test reliability

## Current workflow topology

The repository has three deliberately distinct workflows:

1. **Sequential PR quality gate** (`pr-quality-gate.yml`): one job runs the 46 deterministic Node regression files and eight bounded logic benchmarks sequentially, then checks the Pages source contract, TypeScript project, and production bundle.
2. **Production Pages browser and cognitive audit** (`logic-octopus-production-browser.yml`): runs on relevant pushes to `main` or by manual dispatch. It verifies deployed Pages assets, runs real Chromium smoke tests, captures the live cognitive feed, and uploads evidence. It does not duplicate the full deterministic suite.
3. **Manual selector/fact-locator A/B reference** (`fact-locator-pairing.yml`): the resource-intensive, manually dispatched example of pinned baselines, dependency parity, sequential Chromium A/B experiments, bounded timeouts, and evidence capture.

All former dedicated workflow definitions have been retired after their regression files and logic benchmarks were folded into the single PR gate. The experiment scripts remain available for focused manual investigation; they are not all started automatically on every pull request.

## Operational rule for Actions

Give each run an expected completion window based on its workload. Set one reminder for the check, do other useful work while it runs, and inspect the result once after the reminder plus a small buffer. If the run remains active, set another suitable reminder. Do not poll continuously or start a duplicate run before diagnosing the previous one.

Concurrency groups cancel only superseded runs of the same workflow/PR. The PR gate has one job and executes its checks sequentially, avoiding simultaneous copies of the same lint/build/test work.

## Failure taxonomy

1. **Candidate defect:** tested behavior violates the intended contract. Keep the failing fixture, fix the candidate, and rerun the same gate.
2. **Harness or fixture defect:** the test cannot validly distinguish correct behavior. Fix the harness and preserve the original failure in Git history.
3. **Execution/infrastructure defect:** a server, browser, or workflow step fails to terminate or produces an infrastructure error. Add a bounded timeout and a phase-labelled report; do not rewrite product code to silence an infrastructure failure.
4. **Superseded run:** a newer commit makes the run obsolete. The same-workflow concurrency group cancels the stale run; do not count it as a product defect.
5. **Expected negative control:** a pinned baseline is deliberately known to fail. Record it separately from candidate failure.

## Local commands

```bash
npm ci
npm run test:unit
npm run test:logic-benchmarks
npm run audit:pages
npm run lint
npm run build
```

The `tsconfig.json` project is scoped to application source, the local server, and Vite configuration. Experiment TypeScript prototypes and browser harnesses are not part of the production TypeScript check.

## Evidence retention

The active repository retains two high-quality experiment reports as examples. Routine CI output should be uploaded with short retention rather than committed to `artifacts/` on every run. Retain committed reports only when they demonstrate a reproducible method or acceptance contract.

## What this structure does not claim

- A passing harness is not proof of consciousness, general intelligence, or universal liveness.
- A green test suite covers only the encoded contracts and scenarios.
- Browser smoke tests, deterministic unit tests, and live-feed audits answer different questions; none replaces the others.
