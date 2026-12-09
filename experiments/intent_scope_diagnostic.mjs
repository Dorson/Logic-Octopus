import { IntentInterpreter } from "../src/engine/IntentInterpreter.js";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// Diagnostic only: this intentionally records current mismatches without
// changing production code. Set STRICT_INTENT_SCOPE=1 to make mismatches fail.
const registry = new Set([
  "fs_read", "fs_write", "fs_append", "fs_list", "fs_search",
  "math_eval", "web_search", "web_fetch", "text_summarize",
  "env_explore", "self_test_run"
]);

const cases = [
  {
    id: "search-but-do-not-append",
    prompt: "Search for quorum leases, but don't append the result.",
    expected: { action: ["web_search", "quorum leases"], plan: ["web_search"] },
    reason: "A negated persistence clause must not enter the plan or pollute the search query."
  },
  {
    id: "summarize-but-do-not-save",
    prompt: "Research Byzantine fault tolerance and summarize the results, but do not save or store it.",
    expected: { action: ["web_search", "Byzantine fault tolerance"], plan: ["web_search", "text_summarize"] },
    reason: "The positive research and summary remain; negated persistence must be excluded."
  },
  {
    id: "save-raw-but-do-not-summarize",
    prompt: "Research consistency checkpoints and write raw results to /memory/raw.txt, but do not summarize them.",
    expected: { action: ["web_search", "consistency checkpoints"], plan: ["web_search", "fs_write"] },
    reason: "The saved content must be raw retrieval output, not a summary the user explicitly rejected."
  },
  {
    id: "calculate-but-do-not-save",
    prompt: "Calculate 14 * 6, but do not save the result to /memory/calc.txt.",
    expected: { action: ["math_eval", "14 * 6"], plan: ["math_eval"] },
    reason: "A negated save clause must not create a write step or contaminate calculator arguments."
  },
  {
    id: "do-not-fetch-search-instead",
    prompt: "Do not fetch https://example.com/hidden; search for public documentation instead.",
    expected: { action: ["web_search", "public documentation"], plan: ["web_search"] },
    reason: "The explicit alternative supersedes the negated fetch clause."
  },
  {
    id: "explicitly-do-not-store",
    prompt: "Do not store this data anywhere.",
    expected: { noAction: true, plan: [] },
    reason: "A standalone prohibition on storage is an abstention, not an invitation to semantic fallback."
  },
  {
    id: "positive-research-summary-save-control",
    prompt: "Research Byzantine fault tolerance, summarize the results, and append the summary to /memory/research.txt.",
    expected: {
      action: ["web_search", "Byzantine fault tolerance"],
      plan: ["web_search", "text_summarize", "fs_append"]
    },
    reason: "Positive compound behavior must remain intact while negation handling is improved."
  },
  {
    id: "positive-fetch-summary-control",
    prompt: "Open https://example.com/manual and summarize it.",
    expected: {
      action: ["web_fetch", "https://example.com/manual"],
      plan: ["web_fetch", "text_summarize"]
    },
    reason: "A normal fetch-and-summarize plan is a positive control."
  }
];

function evaluate(testCase) {
  const intent = IntentInterpreter.interpret(testCase.prompt, registry);
  const plan = intent?.steps?.map(step => step.tool) || [];
  const action = [intent?.action?.tool ?? null, String(intent?.action?.args ?? "")];
  const noAction = intent?.kind === "no_action" || Boolean(intent?.action?.abstained);
  const expected = testCase.expected;
  const checks = [];
  if (Object.hasOwn(expected, "noAction")) {
    checks.push({
      name: "no-action classification",
      expected: expected.noAction,
      actual: noAction,
      pass: noAction === expected.noAction
    });
  }
  if (expected.action) {
    checks.push({
      name: "exact action tool and args",
      expected: expected.action,
      actual: action,
      pass: action[0] === expected.action[0] && action[1] === expected.action[1]
    });
  }
  if (expected.actionTool) {
    checks.push({
      name: "action tool",
      expected: expected.actionTool,
      actual: action[0],
      pass: action[0] === expected.actionTool
    });
  }
  checks.push({
    name: "exact ordered plan",
    expected: expected.plan,
    actual: plan,
    pass: JSON.stringify(plan) === JSON.stringify(expected.plan)
  });
  return {
    id: testCase.id,
    prompt: testCase.prompt,
    reason: testCase.reason,
    kind: intent?.kind ?? null,
    action,
    noAction,
    plan,
    checks,
    pass: checks.every(check => check.pass)
  };
}

const results = cases.map(evaluate);
const report = {
  generatedAt: new Date().toISOString(),
  mode: process.env.STRICT_INTENT_SCOPE === "1" ? "strict" : "diagnostic",
  design: "Pure parser regression diagnostic for clause-scoped negation, exact action arguments, ordered plans, no-action abstention, and positive controls. No tools are executed.",
  total: results.length,
  passed: results.filter(result => result.pass).length,
  failed: results.filter(result => !result.pass).length,
  cases: results
};

const outputPath = process.env.INTENT_SCOPE_REPORT ||
  "artifacts/intelligence/intent-scope-diagnostic.json";
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

if (report.failed > 0) {
  console.error("Intent-scope diagnostic found " + report.failed + " mismatched case(s).");
  if (report.mode === "strict") process.exitCode = 1;
}

// Sanity check: the diagnostic must contain both failure probes and controls.
assert.ok(results.some(result => result.id === "positive-research-summary-save-control"));
assert.ok(results.some(result => result.id === "search-but-do-not-append"));
