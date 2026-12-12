# Consequence Ledger: learning from verified outcomes without creating a reward attractor

**Status:** isolated research prototype; not connected to the production selector, AgentCore, scheduler, memory system, or tool execution.

## Why this exists

The Contextual Motivation Field can compare actions using dimensions selected for the present task, but it does not yet know whether its predicted consequences are calibrated. Increasing thought cycles or adding more candidate generators does not solve that gap. The entity needs a disciplined way to compare what it predicted with what was actually observed, at the relevant future horizon.

The Consequence Ledger is a bounded, append-only audit primitive for that purpose. Its job is to improve the quality of future estimates, not to decide what the entity should want.

## Core contract

1. A forecast is recorded with a prediction ID, dimension, outcome type, issued time, horizon, and estimate. Continuous forecasts also carry a lower/upper interval.
2. A separate trusted prediction receipt binds the exact forecast payload to a context cohort, issuer, and observation-tolerance window. It must be authenticated by the calling trust service before the ledger receives it.
3. An outcome is accepted only from a separately trusted observer receipt. That receipt binds the outcome ID, prediction ID, measured value, measurement time, evidence reference, and cohort.
4. An outcome must be measured at or after the forecast target time and no later than the context-approved latest observation time. A late observation is not silently scored as though it happened at the forecast horizon.
5. A prediction can receive one verified outcome. Duplicate receipt/event submissions are idempotent; conflicting corrections are rejected rather than rewriting the record.
6. Context cohort, dimension, outcome type, and forecast horizon are all part of the summary key. The module never pools unrelated contexts or different horizons by default.
7. Under-sampled cohorts return `INSUFFICIENT_SAMPLE` with no score metrics. The default floor is 20 verified outcomes; an explicit lower floor is available for diagnostics, not evidence of production calibration.
8. Capacity is bounded. When full, the ledger rejects new entries instead of silently evicting history. Archiving and durable storage belong to a separate authorized layer.
9. All mutable maps, counters, trusted issuer sets, and capacity controls are private class state. Consumers receive only immutable snapshots and aggregate metrics.

## Why it is not another reward function

Forecast metrics remain a vector rather than being collapsed into a master score. Binary predictions report Brier score, log loss, calibration bins, and expected calibration error. Continuous predictions report signed error, absolute/squared error, interval coverage, interval width, and miss rate. Different failure modes remain visible instead of being hidden by a single number.

These metrics must not be added to the motivation field as universal bonuses or penalties. They are diagnostic evidence for recalibrating future predictions within an appropriately scoped cohort. A poorly calibrated signal should be marked less trustworthy or investigated; the ledger itself does not change policy, override safety, or promote a candidate.

## Avoiding false learning

- **No self-certified truth:** candidate proposals cannot write outcomes or assign their own cohort. The caller must authenticate distinct prediction and outcome issuers.
- **No receipt replay:** each receipt ID is bound to one prediction or outcome event, and receipts bind the exact event payload.
- **No horizon drift:** the trusted prediction context sets an observation tolerance; measurements outside that window are rejected rather than scored against the wrong horizon.
- **No missing-as-failure shortcut:** forecasts without an observed outcome remain pending. A missing observation is not converted into zero, a negative label, or a failed prediction.
- **No fabricated counterfactuals:** outcomes for unchosen actions are not inferred. Only directly observed outcomes enter this prototype; counterfactual methods would need their own evidence and bias controls.
- **No hidden cross-task averaging:** a summary must name its exact cohort, dimension, horizon, and outcome type.
- **No public mutable internal state:** private fields prevent callers from adding fake trusted issuers, rewriting maps, or increasing capacity after construction.
- **No getter/Proxy substitution:** caller inputs and receipts are copied from own data descriptors into null-prototype records; accessors and throwing reflection traps fail closed, and all Proxy objects are rejected by a structured-cloneability check because descriptor traps can also lie. The trust service must still authenticate the actual signed payload and issue a trusted immutable record—the ledger does not replace cryptographic verification.
- **No unbounded memory:** prediction and outcome counts have hard limits. This prototype is in-memory and not durable storage.

## API sketch

```js
const ledger = new ConsequenceLedger({
  trustedPredictionIssuers: ["decision-runtime"],
  trustedOutcomeIssuers: ["independent-observer"],
});

ledger.recordPrediction({
  id: "forecast-001",
  dimension: "task.progress",
  horizonMs: 60_000,
  issuedAt: Date.now(),
  outcomeType: "BINARY",
  estimate: 0.72,
}, trustedPredictionReceipt);

ledger.recordOutcome({
  id: "outcome-001",
  predictionId: "forecast-001",
  value: 1,
  measuredAt: forecastTargetTime,
  evidenceRef: "observation:opaque-reference",
}, independentlyVerifiedOutcomeReceipt);

ledger.summarize({
  cohortId: "task-class:verified-context-id",
  dimension: "task.progress",
  horizonMs: 60_000,
  outcomeType: "BINARY",
});
```

The example receipts are deliberately not constructed here: they must come from an external trusted authority. The implementation checks receipt scope, issuer allowlist, event binding, timestamps, replay, and schema, but it does **not** perform cryptographic signature verification itself. An untrusted caller must never be permitted to set `verified: true` or choose a cohort directly.

## Validation

Run the dependency-free logic benchmark:

```bash
npm run test:consequence-ledger:logic
```

Run the real Chromium browser regression after installing Playwright and its Chromium binary:

```bash
npm install --no-save --package-lock=false playwright@1.65.1
npx playwright install chromium
npm run test:consequence-ledger:browser
```

The browser suite imports the module over HTTP in Chromium and checks the critical receipt, horizon, calibration, cohort, and immutability contracts. The deterministic logic benchmark covers append-only/idempotent behavior, receipt scope and payload binding, receipt replay, independent outcome authorization, cohort isolation, horizon and observation-window enforcement, sample-size suppression, binary and continuous scoring, immutability, hostile object shapes, capacity limits, and 500 generated records across multiple cohorts, dimensions, and horizons in forward/reverse insertion order. A separate encapsulation regression tries to mutate lookalike public fields and confirms private state remains unchanged. The Chromium suite is separate and must pass before any browser/runtime promotion claim.

These are synthetic logic tests. They do not prove real-world forecast skill, authentic provenance, cryptographic trust, durable persistence, causal impact, or production-agent improvement. The next promotion gate is a shadow-mode integration that logs predictions before outcomes are known, joins only independently verified measurements at the declared horizons, and compares calibration by task cohort without changing action selection.
