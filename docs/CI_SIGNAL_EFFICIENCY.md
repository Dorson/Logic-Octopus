## Current workflow topology (18 December 2026)

The repository now uses three deliberately distinct workflows:

1. **Sequential PR quality gate** (`pr-quality-gate.yml`): one job runs the 45 deterministic Node regression files and eight logic benchmarks sequentially, then the Pages source audit, TypeScript check, and production build. It is the only automatically triggered pull-request workflow.
2. **Production Pages browser and cognitive audit** (`logic-octopus-production-browser.yml`): runs after relevant pushes to `main` or by manual dispatch. It verifies the deployed Pages assets, runs real Chromium smoke tests, captures the live cognitive feed, and uploads the evidence. It does not duplicate the full unit suite.
3. **Manual selector/fact-locator A/B reference** (`fact-locator-pairing.yml`): a deliberately expensive, manually dispatched example of pinned baselines, dependency parity, sequential Chromium A/B experiments, bounded timeouts, and evidence capture.

All other dedicated workflow definitions have been retired after their deterministic test files and logic benchmarks were folded into the sequential PR gate. The browser harnesses remain available for focused manual investigation; they are not all launched automatically on every PR.

Operational rule: allow a workflow its expected runtime, set one reminder for the check, then inspect the run once after the reminder. If it is still active, wait another appropriate interval; do not poll it continuously or start a duplicate run.

---

# CI Signal Efficiency and Test Reliability

**Purpose:** make Logic Octopus experiments cheaper to evaluate and make failures attributable. This is test-infrastructure work only; it does not change cognition or production behavior.

## Observed run-history snapshot

Snapshot taken on 12 December 2026 at approximately 05:37 CET from the three open experiment PRs:

| Experiment | Workflow runs | Distinct code heads | Success | Failure | Cancelled | Still active |
|---|---:|---:|---:|---:|---:|---:|
| Consequence Ledger (PR #31) | 24 | 8 | 14 | 7 | 2 | 1 |
| Typed Action Outcomes (PR #32) | 27 | 9 | 18 | 4 | 0 | 5 |
| Goal Completion Proof Gate (PR #33) | 15 | 5 | 9 | 5 | 0 | 1 |
| **Total** | **66** | **22** | **41** | **16** | **2** | **7** |

The 66 runs correspond to 22 distinct heads across the three PR branches. Each code head generally triggered three workflows: the dedicated experiment gate, core interaction regressions, and fact-locator/selector regressions. The repeated workflow sets were caused by rapid successive commits; multiple full A/B suites were running against obsolete heads.

The counters above are not an overall product-quality pass rate. The broad core and fact-locator regression workflows mostly succeeded; the dedicated experiment gates carried most of the failures during iterative development (PR #31: 1/8 success, PR #32: 5/9 success, PR #33: 0/5 success at this snapshot). A failed workflow can mean a candidate defect, a test fixture/runner defect, or an infrastructure timeout. Those categories must not be collapsed. The accurate aggregate is 41 successful, 16 failed, 2 cancelled, and 7 active runs—not “most entire workflows failed.”

## Failure taxonomy

1. **Candidate defect:** the tested behavior violates the intended contract. Keep the failing fixture, fix the candidate, rerun the same gate, and record the before/after result.
2. **Harness or fixture defect:** the test cannot validly distinguish correct behavior (for example, an undeclared fixture or exact floating-point comparison). Fix the harness and preserve the original failed run as evidence.
3. **Execution/infrastructure defect:** a server, browser, tool call, or workflow step fails to terminate or produces an infrastructure error. Add a bounded timeout and a phase-labelled report; do not rewrite product code to silence an infrastructure failure.
4. **Superseded run:** a newer commit makes the run's candidate obsolete. Cancel the previous run for the same PR/workflow; do not count it as a product failure.
5. **Expected negative control:** a pinned baseline is deliberately known to fail a regression. Record the expected control result separately from candidate failure.

## Changes in this PR

### 1. Cancel superseded work

The core and fact-locator workflows now use a concurrency group based on workflow name and pull-request number, with `cancel-in-progress: true`. A new commit to one PR cancels only the older run of the same workflow for that same PR. Different PRs and different workflows remain independent.

This prevents a rapid sequence of small commits from consuming Actions time on tests that cannot validate the current code.

### 2. Bound each browser regression step

The broad workflows now have step-level deadlines for browser A/B tests, an explicit server-readiness deadline, and bounded timeouts for type-check/build. The existing job-level 25/35-minute timeouts remain as the final safety net.

The longer fact-correction/retraction A/B step has a 10-minute cap. The high-load 8,000-file sensory sweep has an 8-minute cap. Other browser steps have 5-minute caps; structured fact-memory has 6 minutes.

### 3. Share only provably identical baseline dependencies

The pinned baseline and candidate package-lock hashes were compared before changing the workflow. The core workflow's five checkouts have identical lockfiles; their dependency manifests also match after excluding Playwright, which the candidate explicitly installs for browser tests. It now installs candidate dependencies once, installs Playwright once, verifies all four baseline manifest/lock hashes, then links the same candidate `node_modules` into those baseline trees.

The locator workflow's six source-module baselines have byte-identical `package.json` and `package-lock.json` files to the candidate at the pinned commits. One guard now verifies both hashes before creating the six symlinks. The two baselines with a different package manifest continue to receive their own dependency installation.

If a future baseline's package manifest or lockfile changes, the workflow fails at the parity guard and requires an explicit dependency decision. It does not silently run an A/B with mismatched environments.

### 4. Bound the fact-correction runner itself

The fact-correction/retraction browser test previously called `agent.handleUser()` inside `page.evaluate()` without an operation-level deadline. Playwright's `page.setDefaultTimeout()` does not bound an arbitrary JavaScript promise running inside `page.evaluate()`.

The runner now:
- Limits each `AgentCore.handleUser()` operation to 20 seconds.
- Limits persistence `saveDirty()` to 30 seconds.
- Limits each outer page evaluation to 180 seconds.
- Labels evaluation phases and prints elapsed time.
- Closes the page after an evaluation error/timeout to terminate any orphan in-page cognition work.
- Reduces the boot wait from 180 to 120 seconds and the ordinary Playwright action timeout from 180 to 30 seconds.

A stall should now become a named phase/operation timeout instead of silently occupying a workflow.

## What this PR deliberately does not do

- It does not weaken acceptance gates or turn a failing candidate into a pass.
- It does not skip broad regressions after a candidate change.
- It does not auto-merge anything.
- It does not rewrite the production cognition or scheduler.
- It does not claim that every historical failure was a harness problem.

## Next efficiency improvement, after this PR is validated

Both broad workflows still create multiple independent `actions/checkout` workspaces. A later experiment could replace the pinned baseline checkouts with one authenticated candidate checkout plus detached Git worktrees. That may reduce checkout post-actions and cleanup time, but it changes workspace construction and should be benchmarked separately against the existing layout.

## Acceptance criteria

- The workflows cancel superseded runs only within the same PR/workflow group.
- Every long-running browser A/B has an explicit per-step timeout.
- The fact-correction runner cannot wait indefinitely on a user-turn or page-evaluation promise.
- Current-head core and locator workflows complete successfully, or produce a phase-labelled timeout/failure that can be fixed directly.
- A candidate regression continues to fail when its acceptance criteria are not met.
