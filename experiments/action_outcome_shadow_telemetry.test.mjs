#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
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

/*
 * Execute the real executeActionStream method in an isolated harness. The method
 * is extracted from the source AST so the regression exercises production code,
 * while imports and side effects outside this method are controlled.
 */
const actionAst = ts.createSourceFile(
  "ActionStreamEngine.js",
  actionSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.JS
);
const actionClass = actionAst.statements.find(
  (node) => ts.isClassDeclaration(node) && node.name?.text === "ActionStreamEngine"
);
assert.ok(actionClass, "ActionStreamEngine class must be present");
const executeMethod = actionClass.members.find(
  (node) => ts.isMethodDeclaration(node) && node.name?.getText(actionAst) === "executeActionStream"
);
assert.ok(executeMethod, "executeActionStream method must be present");
const executeMethodSource = actionSource.slice(executeMethod.getStart(actionAst), executeMethod.end);

let toolInvocationCount = 0;
let releaseCalls = 0;
let throwOnActLog = false;
let throwOnRelease = false;
let toolBehavior = async () => "Created /tmp/latch-recovery.txt";
const runtimeEvents = [];
const runtimeSandbox = {
  performance,
  setTimeout,
  clearTimeout,
  ToolForge: {
    use: (...args) => {
      toolInvocationCount += 1;
      return toolBehavior(...args);
    },
  },
  SDR: {
    release: () => {
      releaseCalls += 1;
      if (throwOnRelease) throw new Error("injected SDR release failure");
    },
  },
  bus: {
    emit: (event, payload) => {
      runtimeEvents.push({ event, payload });
      if (throwOnActLog && payload?.type === "ACT") {
        throwOnActLog = false;
        throw new Error("injected ACT feed event failure");
      }
    },
  },
  classifyToolExecution,
  createActionOutcomeShadowTelemetry,
  recordActionOutcomeShadow,
  snapshotActionOutcomeShadowTelemetry,
};
const IsolatedActionStreamEngine = vm.runInNewContext(
  `(class IsolatedActionStreamEngine { ${executeMethodSource} })`,
  runtimeSandbox
);

function createIsolatedEngine(agent) {
  const engine = new IsolatedActionStreamEngine();
  engine.agent = agent;
  engine.actionHistory = [];
  engine.maxActionHistory = 32;
  engine.actionStats = new Map();
  engine.totalActionsExecuted = 0;
  engine.totalGoalsSatisfied = 0;
  engine.totalPrerequisitesLearned = 0;
  engine.consecutiveUngroundedDeductions = 4;
  engine._isExecutingStream = false;
  engine.actionOutcomeShadowTelemetry = createActionOutcomeShadowTelemetry();
  engine._ingestEmpiricalActionOutcome = () => {};
  return engine;
}

let throwDuringContextLookup = true;
const setupFaultAgent = {
  get ctxSDR() {
    if (throwDuringContextLookup) {
      throwDuringContextLookup = false;
      throw new Error("injected context lookup failure");
    }
    return null;
  },
  ingest: () => {},
};
const recoveryEngine = createIsolatedEngine(setupFaultAgent);
const setupFailureResult = await recoveryEngine.executeActionStream({
  tool: "fs_list", args: "/", desc: "Exercise setup failure recovery",
});
assert.equal(setupFailureResult.success, false, "setup exception must fail the action safely");
assert.equal(recoveryEngine._isExecutingStream, false, "setup exception must always release the execution latch");
assert.equal(toolInvocationCount, 0, "setup failure must not invoke a tool");
assert.equal(recoveryEngine.totalActionsExecuted, 0, "setup failure must not count as an executed tool action");

const recoveredResult = await recoveryEngine.executeActionStream({
  tool: "fs_list", args: "/", desc: "Verify execution resumes after setup failure",
});
assert.equal(recoveredResult.success, true, "a subsequent action must execute after setup failure");
assert.equal(recoveredResult.progressDelta, 0.35, "existing progress increment remains unchanged");
assert.equal(recoveryEngine._isExecutingStream, false, "normal execution must also release the latch");
assert.equal(toolInvocationCount, 1, "the recovered action must invoke the tool exactly once");
assert.equal(recoveryEngine.totalActionsExecuted, 1, "only the recovered real tool invocation is counted");
assert.equal(recoveryEngine.actionHistory.length, 1, "only the recovered action enters action history");
assert.equal(recoveryEngine.consecutiveUngroundedDeductions, 0, "a real action still resets the rumination counter");

let additionalLatchCases = 0;

// Context getter succeeds, but cloning its SDR throws after the latch is raised.
let failCloneOnce = true;
const cloneFailureEngine = createIsolatedEngine({
  ctxSDR: {
    clone() {
      if (failCloneOnce) {
        failCloneOnce = false;
        throw new Error("injected SDR clone failure");
      }
      return null;
    },
  },
  ingest: () => {},
});
const toolCallsBeforeCloneFailure = toolInvocationCount;
await cloneFailureEngine.executeActionStream({ tool: "fs_list", args: "/", desc: "Clone failure" });
assert.equal(cloneFailureEngine._isExecutingStream, false, "SDR clone exception must release the latch");
assert.equal(toolInvocationCount, toolCallsBeforeCloneFailure, "clone failure must not invoke a tool");
additionalLatchCases++;

// A synchronous initial feed event failure also must not strand the scheduler.
const feedFailureEngine = createIsolatedEngine({ ctxSDR: null, ingest: () => {} });
const toolCallsBeforeFeedFailure = toolInvocationCount;
throwOnActLog = true;
await feedFailureEngine.executeActionStream({ tool: "fs_list", args: "/", desc: "Feed log failure" });
assert.equal(feedFailureEngine._isExecutingStream, false, "feed-log exception must release the latch");
assert.equal(toolInvocationCount, toolCallsBeforeFeedFailure, "feed-log failure must not invoke a tool");
additionalLatchCases++;

// A rejected tool promise must release the latch and retain its typed THREW label.
const toolFailureEngine = createIsolatedEngine({ ctxSDR: null, ingest: () => {} });
toolBehavior = async () => { throw new Error("injected tool rejection"); };
await toolFailureEngine.executeActionStream({ tool: "fs_list", args: "/", desc: "Tool rejection" });
assert.equal(toolFailureEngine._isExecutingStream, false, "tool rejection must release the latch");
const toolFailureSnapshot = snapshotActionOutcomeShadowTelemetry(toolFailureEngine.actionOutcomeShadowTelemetry);
assert.equal(toolFailureSnapshot.sampleCount, 1);
assert.equal(toolFailureSnapshot.dispositionCounts.THREW, 1);
additionalLatchCases++;
toolBehavior = async () => "Created /tmp/latch-recovery.txt";

// Failure to recycle a cloned SDR is contained; the latch still resets.
const releaseFailureEngine = createIsolatedEngine({
  ctxSDR: { clone: () => ({ ownedByAction: true }) },
  ingest: () => {},
});
throwOnRelease = true;
const releaseFailureResult = await releaseFailureEngine.executeActionStream({
  tool: "fs_list", args: "/", desc: "SDR release failure",
});
throwOnRelease = false;
assert.equal(releaseFailureResult.success, true);
assert.equal(releaseFailureEngine._isExecutingStream, false, "SDR release exception must not strand the latch");
assert.equal(releaseCalls > 0, true);
additionalLatchCases++;

// During a pending asynchronous tool call, the latch must remain raised.
let resolvePendingTool;
toolBehavior = () => new Promise((resolve) => { resolvePendingTool = resolve; });
const pendingEngine = createIsolatedEngine({ ctxSDR: null, ingest: () => {} });
const pendingExecution = pendingEngine.executeActionStream({
  tool: "fs_list", args: "/", desc: "Pending tool execution",
});
assert.equal(typeof resolvePendingTool, "function");
assert.equal(pendingEngine._isExecutingStream, true, "latch must cover an in-flight tool call");
resolvePendingTool("Created /tmp/pending-complete.txt");
const pendingResult = await pendingExecution;
assert.equal(pendingResult.success, true);
assert.equal(pendingEngine._isExecutingStream, false, "pending completion must release the latch");
additionalLatchCases++;
toolBehavior = async () => "Created /tmp/latch-recovery.txt";

assert.match(profileSource, /actionOutcomeShadow/, "live profile must emit the shadow snapshot");
assert.match(liveTraceSource, /observes the autonomous scheduler/);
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
  latchSetupFailureCases: 1,
  latchRecoveryExecutions: 1,
  additionalLatchCases,
  latchRuntimeScenarios: 2 + additionalLatchCases,
}, null, 2));
