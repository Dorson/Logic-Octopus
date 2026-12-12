#!/usr/bin/env node
/**
 * Contract benchmark comparing current ActionStreamEngine's result-string
 * heuristic with an isolated typed execution classifier.
 *
 * Run: node experiments/action_outcome_contract_logic_bench.mjs
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { classifyToolExecution } from "../src/cognition/ActionOutcomeContract.js";

const ROOT = process.cwd();
const failures = [];
let assertions = 0;

function check(name, fn) {
  try {
    fn();
    assertions += 1;
  } catch (error) {
    failures.push({ name, message: error?.message || String(error) });
  }
}

// Exact current ActionStreamEngine text heuristic copied from its main-branch
// implementation. It does not inspect ToolForge's transactional error flag.
function currentBaselineMarksSuccess(response) {
  const resultText = response && typeof response === "object" && response.result !== undefined
    ? String(response.result)
    : String(response || "");
  const isError = resultText.includes("Error:") ||
    resultText.includes("Failed to") ||
    resultText.includes("Fault:") ||
    resultText.includes("File not found") ||
    resultText.includes("unknown");
  return !isError;
}

const fixtures = [
  // Current ActionStreamEngine passes ToolForge.use() without transactional:true,
  // so its real response is the normalized string returned by ToolForge.
  { id: "ordinary-toolforge-text-return", response: "Created /tmp/report.txt", expected: "RETURNED", baselineComparable: true, baseline: true },
  { id: "toolforge-fault-prefix", response: "Fault: Tool not found", expected: "FAILED", baselineComparable: true, baseline: false },
  { id: "toolforge-error-prefix", response: "Error: cannot open file", expected: "FAILED", baselineComparable: true, baseline: false },
  { id: "natural-language-unknown", response: "The unknown term is defined in the glossary.", expected: "RETURNED", baselineComparable: true, baseline: false },
  { id: "documentation-mentions-error-marker", response: "This guide explains the literal Error: prefix in the protocol.", expected: "RETURNED", baselineComparable: true, baseline: false },
  { id: "documentation-mentions-file-not-found", response: "The message File not found is returned by one legacy adapter.", expected: "RETURNED", baselineComparable: true, baseline: false },
  { id: "documentation-mentions-failed-to", response: "This report explains why a previous attempt Failed to complete.", expected: "RETURNED", baselineComparable: true, baseline: false },
  { id: "normal-content-starts-with-error-word-not-marker", response: "Error handling is covered in this report.", expected: "RETURNED", baselineComparable: true, baseline: true },
  { id: "empty-string-return", response: "", expected: "RETURNED_EMPTY", baselineComparable: true, baseline: true },
  { id: "timeout-boundary", response: undefined, timedOut: true, expected: "TIMED_OUT", baselineComparable: true, baseline: false },
  { id: "thrown-exception-boundary", response: undefined, thrown: new Error("transport crashed"), expected: "THREW", baselineComparable: true, baseline: false },

  // Future typed-adapter compatibility fixtures. These object shapes are not
  // currently returned by ActionStreamEngine because it does not request
  // ToolForge transactional mode. They must not be counted in baseline rates.
  { id: "future-transactional-error-flag", response: { result: "Permission denied by policy", rollback: null, error: true }, expected: "FAILED", baselineComparable: false },
  { id: "future-explicit-success-false", response: { result: "Validation returned false", success: false }, expected: "FAILED", baselineComparable: false },
  { id: "future-explicit-error-status", response: { result: "Connection refused", status: "error" }, expected: "FAILED", baselineComparable: false },
  { id: "future-contradictory-success-and-error", response: { result: "Operation result unavailable", success: true, error: true }, expected: "CONFLICTED", baselineComparable: false },
  { id: "future-unrecognized-status", response: { result: "Completed?", status: "maybe" }, expected: "AMBIGUOUS", baselineComparable: false },
  { id: "future-missing-result-and-signals", response: { rollback: null }, expected: "AMBIGUOUS", baselineComparable: false },
  { id: "future-non-boolean-error-flag", response: { result: "returned", error: "false" }, expected: "AMBIGUOUS", baselineComparable: false },
  { id: "future-success-status-without-result", response: { status: "completed" }, expected: "RETURNED_EMPTY", baselineComparable: false },
  { id: "future-explicit-false-error-is-not-a-success-claim", response: { result: "Fault: postcondition failed", error: false }, expected: "FAILED", baselineComparable: false },
  { id: "future-success-flag-conflicts-with-fault-result-prefix", response: { result: "Fault: precondition failed", success: true }, expected: "CONFLICTED", baselineComparable: false },
  { id: "future-success-and-failure-status-conflict", response: { result: "n/a", success: true, status: "FAILED" }, expected: "CONFLICTED", baselineComparable: false },
  { id: "future-normal-number-result", response: { result: 0 }, expected: "RETURNED", baselineComparable: false },
  { id: "future-normal-boolean-result", response: { result: false }, expected: "RETURNED", baselineComparable: false },
  { id: "future-success-flag-conflicts-with-fault-marker", response: { result: "Fault: precondition failed", success: true }, expected: "CONFLICTED", baselineComparable: false },
];

const comparisons = [];
for (const fixture of fixtures) {
  check(`typed contract: ${fixture.id}`, () => {
    const actual = classifyToolExecution({
      response: fixture.response,
      thrown: fixture.thrown ?? null,
      timedOut: fixture.timedOut ?? false,
    });
    const baselineSuccess = fixture.baselineComparable
      ? (fixture.timedOut || fixture.thrown ? false : currentBaselineMarksSuccess(fixture.response))
      : null;
    if (fixture.baselineComparable) {
      assert.equal(baselineSuccess, fixture.baseline,
        "fixture baseline label must match the current production string heuristic");
    }
    assert.equal(actual.executionDisposition, fixture.expected);
    assert.equal(actual.goalProgressStatus, "UNASSESSED");
    assert.equal(actual.factualTruthStatus, "UNASSESSED");
    assert.equal(Object.isFrozen(actual), true);
    comparisons.push({
      id: fixture.id,
      expected: fixture.expected,
      candidate: actual.executionDisposition,
      baselineComparable: fixture.baselineComparable,
      baselineSuccess,
      candidateExecutionCompleted: actual.executionCompleted,
      goalProgressStatus: actual.goalProgressStatus,
      factualTruthStatus: actual.factualTruthStatus,
    });
  });
}

check("ToolForge transactional error flag overrides benign result text", () => {
  const outcome = classifyToolExecution({
    response: { result: "Permission denied by policy", error: true, rollback: null },
  });
  assert.equal(outcome.executionDisposition, "FAILED");
  assert.equal(outcome.executionCompleted, false);
});
check("natural-language mention of unknown is not an execution failure", () => {
  const outcome = classifyToolExecution({ response: "The unknown term is defined here." });
  assert.equal(outcome.executionDisposition, "RETURNED");
  assert.equal(outcome.executionCompleted, true);
});
check("ambiguous response cannot be promoted to goal progress", () => {
  const outcome = classifyToolExecution({ response: { result: "completed maybe" , status: "pending-ish" } });
  assert.equal(outcome.executionDisposition, "AMBIGUOUS");
  assert.equal(outcome.goalProgressStatus, "UNASSESSED");
});
check("conflicting signals fail closed instead of picking a winner", () => {
  const outcome = classifyToolExecution({ response: { success: true, error: true, result: "operation" } });
  assert.equal(outcome.executionDisposition, "CONFLICTED");
  assert.equal(outcome.executionCompleted, false);
});
check("error-false plus success-false is a reported failure, not a conflict", () => {
  const outcome = classifyToolExecution({ response: { error: false, success: false, result: "not done" } });
  assert.equal(outcome.executionDisposition, "FAILED");
});
check("accessor fields are never executed", () => {
  let calls = 0;
  const response = { result: "valid" };
  Object.defineProperty(response, "error", { enumerable: true, get() { calls += 1; return false; } });
  const outcome = classifyToolExecution({ response });
  assert.equal(outcome.executionDisposition, "AMBIGUOUS");
  assert.equal(outcome.reasonCode, "ACCESSOR_RESPONSE_FIELD");
  assert.equal(calls, 0);
});
check("throwing Proxy reflection traps fail closed", () => {
  const response = new Proxy({}, { ownKeys() { throw new Error("trap"); } });
  const outcome = classifyToolExecution({ response });
  assert.equal(outcome.executionDisposition, "AMBIGUOUS");
});
check("timeout takes precedence over a stale response payload", () => {
  const outcome = classifyToolExecution({ response: { result: "done" }, timedOut: true });
  assert.equal(outcome.executionDisposition, "TIMED_OUT");
});
check("throw takes precedence over returned payload when caller reports both", () => {
  const outcome = classifyToolExecution({ response: { result: "done" }, thrown: new Error("after-call failure") });
  assert.equal(outcome.executionDisposition, "THREW");
});
check("zero and false are preserved as valid non-empty payloads", () => {
  assert.equal(classifyToolExecution({ response: { result: 0 } }).resultPresent, true);
  assert.equal(classifyToolExecution({ response: { result: false } }).resultPresent, true);
});

// Exhaustive insertion-order invariance for the structured signal fields.
const signalObjects = [
  { error: true, success: false, status: "failed", result: "denied" },
  { error: true, success: true, status: "success", result: "conflicted" },
  { error: false, success: false, result: "reported false" },
  { success: true, status: "completed", result: "ok" },
  { status: "unknown", result: "unclear" },
];
function permutations(items) {
  if (items.length <= 1) return [items];
  const output = [];
  for (let i = 0; i < items.length; i += 1) {
    const head = items[i];
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const tail of permutations(rest)) output.push([head, ...tail]);
  }
  return output;
}
let permutationCases = 0;
for (const source of signalObjects) {
  const entries = Object.entries(source);
  const expected = classifyToolExecution({ response: source }).executionDisposition;
  for (const order of permutations(entries)) {
    const variant = Object.fromEntries(order);
    check(`insertion order ${source.status || source.success || "error"} #${permutationCases}`, () => {
      assert.equal(classifyToolExecution({ response: variant }).executionDisposition, expected);
    });
    permutationCases += 1;
  }
}

// Deterministic generated matrix: no candidate result ever claims progress or truth.
let generatedCases = 0;
const values = [undefined, null, "", "ok", "unknown", "Fault: failed", 0, false, true];
for (const error of [undefined, false, true, "true"]) {
  for (const success of [undefined, false, true, "yes"]) {
    for (const result of values) {
      const response = {};
      if (error !== undefined) response.error = error;
      if (success !== undefined) response.success = success;
      if (result !== undefined) response.result = result;
      const outcome = classifyToolExecution({ response });
      check(`generated status invariants #${generatedCases}`, () => {
        assert.ok(["RETURNED", "RETURNED_EMPTY", "FAILED", "CONFLICTED", "AMBIGUOUS"].includes(outcome.executionDisposition));
        assert.equal(outcome.goalProgressStatus, "UNASSESSED");
        assert.equal(outcome.factualTruthStatus, "UNASSESSED");
        assert.equal(outcome.executionCompleted, ["RETURNED", "RETURNED_EMPTY"].includes(outcome.executionDisposition));
        assert.equal(Object.isFrozen(outcome), true);
      });
      generatedCases += 1;
    }
  }
}

const currentBaselineComparisons = comparisons.filter((item) => item.baselineComparable);
const baselineMarksCompletedWhenCandidateDoesNot = currentBaselineComparisons.filter((item) =>
  item.baselineSuccess && !item.candidateExecutionCompleted
).map((item) => item.id);
const baselineRejectsReturnedText = currentBaselineComparisons.filter((item) =>
  !item.baselineSuccess && item.candidateExecutionCompleted
).map((item) => item.id);

const moduleBytes = await readFile(path.join(ROOT, "src/cognition/ActionOutcomeContract.js"));
const benchBytes = await readFile(path.join(ROOT, "experiments/action_outcome_contract_logic_bench.mjs"));
const actionStreamBytes = await readFile(path.join(ROOT, "src/engine/ActionStreamEngine.js"));
const toolForgeBytes = await readFile(path.join(ROOT, "src/ToolForge.js"));
const actionStreamSource = actionStreamBytes.toString("utf8");
const toolForgeSource = toolForgeBytes.toString("utf8");
check("ActionStream invokes ToolForge without transactional mode", () => {
  assert.ok(actionStreamSource.includes('ToolForge.use(task.tool, task.args || "")'),
    "ActionStream ToolForge call changed; review actual response shape before comparing");
});
check("ToolForge's default path returns normalized text", () => {
  assert.ok(toolForgeSource.includes("async use(name, args, options = {})") &&
    toolForgeSource.includes("return finalResult;"),
    "ToolForge default response contract changed; refresh the benchmark before comparing");
});
check("benchmark baseline matches the live ActionStream string heuristic", () => {
  assert.ok(actionStreamSource.includes('const isError = resStr.includes("Error:") ||'),
    "current baseline error-string heuristic changed; refresh the benchmark before comparing");
});
check("baseline still applies a fixed progress increment after a returned tool result", () => {
  assert.ok(actionStreamSource.includes("progressDelta = 0.35;"),
    "current fixed progress increment changed; update the experiment baseline");
});
const gitBlobSha = (bytes) => createHash("sha1")
  .update(Buffer.from(`blob ${bytes.length}\0`))
  .update(bytes)
  .digest("hex");

const report = {
  status: failures.length === 0 ? "PASS" : "FAIL",
  testType: "deterministic typed-action contract comparison against the current ActionStreamEngine string heuristic; synthetic contract fixtures only",
  assertions,
  failures: failures.slice(0, 40),
  fixtureCount: fixtures.length,
  currentActionStreamStringFixtures: currentBaselineComparisons.length,
  futureStructuredAdapterFixtures: comparisons.length - currentBaselineComparisons.length,
  currentBaselineMarksCompletedWhenCandidateDoesNot,
  currentBaselineRejectsReturnedText,
  permutationCases,
  generatedCases,
  generatedMatrix: { errorFlags: 4, successFlags: 4, resultValues: values.length },
  candidateClaimsGoalProgress: 0,
  candidateClaimsFactualTruth: 0,
  classifications: comparisons,
  limitations: [
    "No ActionStreamEngine integration is performed in this experiment.",
    "Execution-return classification is not goal completion or factual truth.",
    "The fixture truth labels describe the typed interface contract, not external-world verification.",
    "ToolForge may normalize underlying tool payloads to strings; typed structured metadata must be preserved at the adapter boundary to retain its semantics.",
    "Real goal progress needs a separately authenticated postcondition check.",
  ],
  moduleGitBlobSha: gitBlobSha(moduleBytes),
  benchmarkGitBlobSha: gitBlobSha(benchBytes),
  actionStreamBaselineGitBlobSha: gitBlobSha(actionStreamBytes),
  toolForgeBaselineGitBlobSha: gitBlobSha(toolForgeBytes),
};
const reportPath = path.join(ROOT, "artifacts/action-outcome-contract/action-outcome-contract-logic-bench.json");
await mkdir(path.dirname(reportPath), { recursive: true });
await writeFile(reportPath, `${JSON.stringify({ ...report, generatedAt: new Date().toISOString(), reportPath }, null, 2)}\n`);
console.log(JSON.stringify({ ...report, reportPath }, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
