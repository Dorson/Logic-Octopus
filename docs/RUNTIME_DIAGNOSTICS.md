# Runtime Diagnostics and Developer Tests

## Production runtime

The deployed agent exposes two backwards-compatible ToolForge operations:

- `self_test_run`
- `run_self_diagnostics`

Both return the same passive snapshot from `src/agent/RuntimeHealthMonitor.js`. The snapshot reports graph size, working-memory buffer length, selected live cognitive metrics, and threshold warnings.

The snapshot is read-only. It does not create graph nodes, append to the VFS, publish events, invoke tools, perform network requests, or launch a diagnostic suite. It is evaluated only when requested. The production scheduler does not run the legacy multi-hundred-test suite.

## Developer and CI validation

Regression tests, controlled graph fixtures, browser A/B harnesses, production browser audits, and benchmarks live under `experiments/`. Run focused checks with:

```bash
npm run test:runtime-health
npm run test:selftest-cascade-isolation
npm run build
```

Developer tests must use detached fixtures where practical. Tests that need a live application must observe it without mutating user state. A diagnostic is not evidence that the product is healthy merely because it executed; reports must include concrete checks, outcomes, and known limitations.

## Legacy suite retirement

The historical in-app suite was removed from the production bundle because it mixed runtime monitoring with hundreds of test cases, some of which wrote to the live VFS or graph. Its prior source remains available in repository history. Current behavior is covered by targeted regression tests and dedicated browser audits rather than by running that suite inside every user session.
