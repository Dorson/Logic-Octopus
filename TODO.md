# Active engineering backlog

Last reviewed: 18 December 2026.

This file replaces two overlapping historical roadmaps (`TODO.txt` and `todo.txt`). Their completed milestone detail remains in Git history; this file is the current action list.

## Maintenance branch

- [ ] Complete the sequential PR quality gate for `maintenance/runtime-health-isolation-20261218`.
- [ ] Review the full run result, including deterministic tests, logic benchmarks, Pages source audit, TypeScript validation, and production build.
- [ ] Open and merge the maintenance PR only after the current-head checks pass.
- [ ] After merge, verify the deployed Pages assets, Chromium smoke test, and live cognitive-feed audit.

## Follow-up product investigations

- [ ] Re-run the natural cognitive-feed QA coverage audit. The previous capture found that many autonomous QA assessments were not eligible for the structured tensor comparison path; measure current eligibility and mismatch rates after recent memory changes.
- [ ] Resume the isolated reverse-SUBJECT relation-index experiment only after its bounded benchmark completes and all typed-relation mutation paths can invalidate the index safely.

## Completed in this maintenance

- [x] Remove the mutating multi-hundred-test suite from the production cognition loop; retain passive read-only runtime health snapshots.
- [x] Harden the local source-editing API with loopback binding, same-origin session validation, a strict source-path boundary, bounded requests, and atomic patch/rollback operations.
- [x] Consolidate GitHub Actions into one sequential PR gate, one production Pages/feed audit, and one manual heavy A/B reference workflow.
- [x] Keep production metrics and self-calibration separate from developer test fixtures and saved experiment reports.
- [x] Retain only two high-quality experiment examples and their matching historical reports.
