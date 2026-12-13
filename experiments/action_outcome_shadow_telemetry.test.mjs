#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createActionOutcomeShadowTelemetry,
  recordActionOutcomeShadow,
  snapshotActionOutcomeShadowTelemetry,
  ACTION_OUTCOME_SHADOW_MAX_RECENT,
} from "../src/cognition/ActionOutcomeShadowTelemetry.js";
import { classifyToolExecution } from "../src/cognition/ActionOutcomeContract.js";

function legacyHeuristicSuccess(responseText) {
  const resultText = String(responseText || "");
  const isError = resultText.includes("Error:") ||
    resultText.includes("Failed to") ||
    resultText.includes("Fault:") ||
    resultText.includes("File not found") ||
    resultText.includes("unknown");
  return !isError;
}

const fixtures = [
  { name: "ordinary success", text: "Created /tmp/report.txt", disposition: "RETURNED", mismatch: false },
  { name: "natural language unknown", text: "The unknown term is explained in the report.", disposition: "RETURNED", mismatch: true },
  { name: "quoted missing-file marker", text: "The guide documents the phrase File not found.", disposition: "RETURNED", mismatch: true },
  { name: "quoted error marker", text: "This manual explains the literal Error: prefix.", disposition: "RETURNED", mismatch: true },
  { name: "quoted failed-to phrase", text: "This report explains why a previous attempt Failed to complete.", disposition: "RETURNED", mismatch: true },
  { name: "actual failure marker", text: "Fault: permission denied", disposition: "FAILED", mismatch: false },
  { name: "empty response", text: "", disposition: "RETURNED_EMPTY", mismatch: false },
];

const telemetry = createActionOutcomeShadowTelemetry();
for (const fixture of fixtures) {
  const outcome = classifyToolExecution({ response: fixture.text });
  assert.equal(outcome.executionDisposition, fixture.disposition, fixture.name);
  const record = recordActionOutcomeShadow(telemetry, outcome, legacyHeuristicSuccess(fixture.text), "test_tool");
  assert.ok(record, fixture.name);
  assert.equal(record.returnClassificationDisagreement, fixture.mismatch, fixture.name);
  assert.equal(outcome.goalProgressStatus, "UNASSESSED", fixture.name);
  assert.equal(outcome.factualTruthStatus, "UNASSESSED", fixture.name);
}

const priorDisagreements = snapshotActionOutcomeShadowTelemetry(telemetry).returnClassificationDisagreementCount;
assert.equal(telemetry.returnClassificationDisagreementCount, undefined, "mutable telemetry counters must remain private");
recordActionOutcomeShadow(telemetry, classifyToolExecution({ timedOut: true }), false, "timeout_tool");
recordActionOutcomeShadow(telemetry, classifyToolExecution({ thrown: new Error("transport failure") }), false, "throw_tool");
assert.equal(telemetry.returnClassificationDisagreementCount, priorDisagreements);

for (let i = 0; i < 20; i += 1) {
  recordActionOutcomeShadow(telemetry, classifyToolExecution({ response: `created item ${i}` }), true, `tool_${i}`);
}
const snapshot = snapshotActionOutcomeShadowTelemetry(telemetry);
assert.equal(snapshot.sampleCount, fixtures.length + 2 + 20);
assert.equal(snapshot.recent.length, ACTION_OUTCOME_SHADOW_MAX_RECENT);
assert.equal(snapshot.recent.at(-1).tool, "tool_19");
assert.equal(snapshot.returnClassificationDisagreementCount, priorDisagreements);
assert.ok(Object.isFrozen(snapshot));
assert.ok(Object.isFrozen(snapshot.dispositionCounts));
assert.ok(Object.isFrozen(snapshot.recent));
assert.throws(() => snapshot.recent.pop(), TypeError);
assert.equal(snapshot.recent.length, ACTION_OUTCOME_SHADOW_MAX_RECENT);
assert.equal(Object.keys(telemetry).length, 0, "tracker handle exposes no mutable state");
assert.ok(Object.isFrozen(telemetry), "tracker handle cannot be replaced or extended");
assert.equal(recordActionOutcomeShadow({}, classifyToolExecution({ response: "created" }), true, "invalid"), null);
assert.equal(snapshotActionOutcomeShadowTelemetry({}), null);
assert.equal(recordActionOutcomeShadow(telemetry, {}, true, "invalid"), null);

const actionSource = await readFile(new URL("../src/engine/ActionStreamEngine.js", import.meta.url), "utf8");
const profileSource = await readFile(new URL("./profile_live_feed_and_wisdom.mjs", import.meta.url), "utf8");
const liveTraceSource = await readFile(new URL("./action_outcome_live_trace_browser.mjs", import.meta.url), "utf8");
assert.match(actionSource, /classifyToolExecution/);
assert.match(actionSource, /recordActionOutcomeShadow/);
assert.match(actionSource, /getActionOutcomeShadowSnapshot/);
assert.match(actionSource, /success = !isError;/, "shadow capture must retain legacy operational behavior");
assert.match(actionSource, /progressDelta = 0\.35;/, "this experiment must not alter goal progress policy");
assert.match(actionSource, /completeGoal\(currentGoal\.sdr, true\)/, "this experiment must not alter goal completion policy");
assert.match(profileSource, /actionOutcomeShadow/, "live profile must emit the shadow snapshot");
assert.match(liveTraceSource, /passively observes the autonomous scheduler/);
assert.match(liveTraceSource, /promptsSent: 0/);
assert.match(liveTraceSource, /goalsInjected: 0/);
assert.match(liveTraceSource, /toolsInvokedByRunner: 0/);
assert.doesNotMatch(liveTraceSource, /handleUser\(|enqueueTask\(|executeActionStream\(|ToolForge\.use\(/, "passive trace must not inject work or invoke tools");
assert.match(liveTraceSource, /INSUFFICIENT_SAMPLE/);
assert.match(liveTraceSource, /action-outcome-live-trace.json/);

console.log(JSON.stringify({
  status: "PASS",
  fixtureCases: fixtures.length,
  mismatchCases: fixtures.filter((item) => item.mismatch).length,
  timeoutAndThrowCases: 2,
  boundedHistory: snapshot.recent.length,
  totalSamples: snapshot.sampleCount,
  disagreements: snapshot.returnClassificationDisagreementCount,
  integrationAssertions: 14,
}, null, 2));
