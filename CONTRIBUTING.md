# Contributing to Logic Octopus

All code, test, workflow, and documentation changes should follow the repository's evidence-based development process.

## Required reading

1. [Development, testing and merge quality gates](docs/DEVELOPMENT_QUALITY_GATES.md) — change tiers, quality matrix, test evidence, merge blockers, and post-merge checks.
2. [Cognitive regression and hostile-change defense](docs/COGNITIVE_REGRESSION_DEFENSE.md) — how to detect intentional or accidental degradation of reasoning, memory, truth calibration, task fidelity, autonomy and runtime quality.
3. [CI signal efficiency and test reliability](docs/CI_SIGNAL_EFFICIENCY.md) — active GitHub Actions workflows, triggers, and operational guidance.
3. [Experiments and regression tests](experiments/README.md) — local commands and the retained browser A/B reference experiments.
4. [Architecture](docs/ARCHITECTURE.md) and [modularity guidelines](docs/MODULARITY_GUIDELINES.md) when changing runtime structure or data flow.

## Development workflow

1. Start from an up-to-date `main` and identify one reproducible issue or bounded improvement.
2. Define the intended contract, acceptance criteria, risk tier, and failure cases before implementation.
3. Create a focused branch and keep one coherent production change per pull request. Separate test-harness repairs from production behavior changes when that makes the evidence easier to interpret.
4. Add or update tests alongside the change. First run the focused regression test, then the standard sequential gate:

   ```bash
   npm ci
   npm run test:unit
   npm run test:logic-benchmarks
   npm run audit:pages
   npm run lint
   npm run build
   ```

5. For UI, persistence, browser, or integration changes, run the matching path-triggered Chromium workflow and inspect the generated report. For cognitive, stochastic, or performance changes, follow the [cognitive regression defense](docs/COGNITIVE_REGRESSION_DEFENSE.md): define protected capabilities and invariants, inspect the full diff for metric/test weakening, run adversarial and representative mutation tests, compare exact base/candidate builds, and record uncertainty.
6. Complete the pull-request template. Record exact SHAs, run links, report artifacts, observed outcomes, and every failed or skipped check. A green workflow summary does not replace report inspection.
7. Do not merge candidate failures or unexplained red checks. A rare waiver requires explicit evidence, a linked follow-up issue, residual-risk statement, and maintainer sign-off.
8. Perform the relevant post-merge checks against the merge commit and deployed application before declaring the work complete.

## Runtime and dependency notes

- Use Node.js 22, matching the CI workflows.
- Use `npm ci` for locked dependency installation.
- Keep production runtime dependencies minimal and update the lockfile whenever package manifests change.
- Never commit API keys, credentials, personal data, generated browser profiles, or unreviewed experiment output.
- Keep experiments bounded and reproducible. Do not run repeated or concurrent copies of long browser workflows when one correctly scoped run will answer the question.

## Pull requests

Use the default [pull request template](.github/PULL_REQUEST_TEMPLATE.md). Keep the PR scoped, describe both intended and out-of-scope behavior, and distinguish a production change from instrumentation or test-only work.
