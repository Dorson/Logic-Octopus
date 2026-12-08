import assert from "node:assert/strict";
import { IntentInterpreter } from "../src/engine/IntentInterpreter.js";

const registry = new Set([
  "fs_read",
  "fs_write",
  "fs_append",
  "fs_list",
  "fs_search",
  "math_eval",
  "web_search",
  "web_fetch",
  "text_summarize",
  "env_explore",
  "self_test_run",
  "synthesize_tool",
  "bit_cluster",
  "bit_infer"
]);

const cases = [
  {
    id: "read-web-article-summarize-save",
    prompt: "Read this article about distributed systems at https://example.com/overview, summarize it, and save it to /memory/distributed-systems.txt.",
    action: ["web_fetch", "https://example.com/overview"],
    plan: ["web_fetch", "text_summarize", "fs_append"],
    templates: { 2: "/memory/distributed-systems.txt | {{PREVIOUS_RESULT}}" }
  },
  {
    id: "read-local-file",
    prompt: "Read /memory/scratchpad.txt",
    action: ["fs_read", "/memory/scratchpad.txt"],
    plan: ["fs_list", "fs_read"],
    args: { 0: "/memory", 1: "/memory/scratchpad.txt" }
  },
  {
    id: "write-scratchpad-file",
    prompt: "write file /memory/scratchpad.txt: benchmark note",
    action: ["fs_write", "/memory/scratchpad.txt | benchmark note"],
    plan: ["fs_write"],
    args: { 0: "/memory/scratchpad.txt | benchmark note" }
  },
  {
    id: "search-local-notes",
    prompt: "Search my local notes for quorum lease",
    action: ["fs_search", "quorum lease"],
    plan: ["fs_search"],
    args: { 0: "quorum lease" }
  },
  {
    id: "research-summarize-append",
    prompt: "Research Byzantine fault tolerance, summarize the results, and append the summary to /memory/research.txt.",
    action: ["web_search", "Byzantine fault tolerance"],
    plan: ["web_search", "text_summarize", "fs_append"],
    templates: { 2: "/memory/research.txt | {{PREVIOUS_RESULT}}" }
  },
  {
    id: "list-files-under-directory",
    prompt: "List files under /memory",
    action: ["fs_list", "/memory"],
    plan: ["fs_list"],
    args: { 0: "/memory" }
  },
  {
    id: "list-explicit-directory",
    prompt: "List directory /memory",
    action: ["fs_list", "/memory"],
    plan: ["fs_list"],
    args: { 0: "/memory" }
  },
  {
    id: "calculate-expression",
    prompt: "Calculate 17 * 19",
    action: ["math_eval", "17 * 19"],
    plan: ["math_eval"],
    args: { 0: "17 * 19" }
  },
  {
    id: "calculate-and-write-result",
    prompt: "Calculate 17 * 19 and write the result to /memory/calculation.txt.",
    action: ["math_eval", "17 * 19"],
    plan: ["math_eval", "fs_write"],
    args: { 0: "17 * 19" },
    templates: { 1: "/memory/calculation.txt | {{PREVIOUS_RESULT}}" }
  },
  {
    id: "open-web-page-and-summarize",
    prompt: "Open https://example.com/manual and summarize it",
    action: ["web_fetch", "https://example.com/manual"],
    plan: ["web_fetch", "text_summarize"],
    templates: { 1: "{{PREVIOUS_RESULT}}" }
  },
  {
    id: "run-system-diagnostics",
    prompt: "Run system diagnostics and verify tool health",
    action: ["self_test_run", "fast"],
    plan: ["env_explore", "self_test_run"],
    args: { 0: "", 1: "fast" }
  }
];

const report = [];
for (const testCase of cases) {
  const intent = IntentInterpreter.interpret(testCase.prompt, registry);
  assert.ok(intent, testCase.id + ": intent should be recognized");
  assert.deepEqual(
    [intent.action.tool, intent.action.args],
    testCase.action,
    testCase.id + ": canonical immediate action"
  );
  assert.deepEqual(
    intent.steps.map(step => step.tool),
    testCase.plan,
    testCase.id + ": canonical ordered plan"
  );

  for (const [rawIndex, expectedArgs] of Object.entries(testCase.args || {})) {
    assert.equal(intent.steps[Number(rawIndex)].args, expectedArgs, testCase.id + ": step args " + rawIndex);
  }
  for (const [rawIndex, expectedTemplate] of Object.entries(testCase.templates || {})) {
    assert.equal(intent.steps[Number(rawIndex)].argsTemplate, expectedTemplate, testCase.id + ": handoff template " + rawIndex);
  }

  // Every call must return fresh mutable plan data; a consumer cannot corrupt
  // the next consumer's interpretation by editing its copy.
  const secondRead = IntentInterpreter.interpret(testCase.prompt, registry);
  assert.deepEqual(secondRead, intent, testCase.id + ": deterministic repeated parse");
  if (intent.steps[0]) intent.steps[0].args = "__consumer_mutation__";
  const thirdRead = IntentInterpreter.interpret(testCase.prompt, registry);
  assert.notEqual(thirdRead.steps[0]?.args, "__consumer_mutation__", testCase.id + ": fresh plan copy");

  report.push({
    id: testCase.id,
    kind: secondRead.kind,
    actionTool: secondRead.action.tool,
    stepTools: secondRead.steps.map(step => step.tool),
    correct: true
  });
}

assert.equal(
  IntentInterpreter.interpret("Reflect on why trust and accountability matter.", registry),
  null,
  "unclassified requests must fall through to the higher-level reasoning path"
);

const noActionPrompts = [
  "I am thinking aloud about why long-term projects succeed or fail. Help me discuss the trade-offs before choosing an action.",
  "What is a useful way to think about building reliable systems when there is no immediate operation to perform?",
  "I am exploring options and weighing possible approaches. Do not execute anything yet.",
  "Can we talk through the advantages and disadvantages of different ways to organize a complex project?",
  "Explain the idea of overlap between two sets; do not calculate a particular pair.",
  "Can we discuss why task plans sometimes need revision without updating the live plan?",
  "I'm curious what a live system scan might reveal, but I am not asking you to run one.",
  "Let's consider what our peers might know about replicated voting; do not query or contact other nodes.",
  "I am reflecting on earlier discussions about the project, but I am not asking to retrieve anything.",
  "Let's talk about bridge concepts in graphs at a high level, with no graph inspection."
];
for (const prompt of noActionPrompts) {
  const noAction = IntentInterpreter.interpret(prompt, registry);
  assert.equal(noAction?.kind, "no_action", "explicitly non-operational language must abstain: " + prompt);
  assert.equal(noAction?.action?.tool, null, "no-action intent must not nominate a tool");
  assert.equal(noAction?.action?.abstained, true, "no-action intent must advertise abstention");
  assert.deepEqual(noAction?.steps, [], "no-action intent must not create executable plan steps");
}

for (const prompt of [
  "I am thinking aloud about why long-term projects succeed or fail. Help me discuss the trade-offs before choosing an action.",
  "What is a useful way to think about building reliable systems when there is no immediate operation to perform?",
  "I am exploring options and weighing possible approaches. Do not execute anything yet.",
  "Can we talk through the advantages and disadvantages of different ways to organize a complex project?",
  "Explain the idea of overlap between two sets; do not calculate a particular pair.",
  "Can we discuss why task plans sometimes need revision without updating the live plan?",
  "I'm curious what a live system scan might reveal, but I am not asking you to run one."
]) {
  const noAction = IntentInterpreter.interpret(prompt, registry);
  assert.equal(noAction?.kind, "no_action", "explicitly non-operational language must abstain: " + prompt);
  assert.equal(noAction?.action?.tool, null, "no-action intent must not nominate a tool");
  assert.equal(noAction?.action?.abstained, true, "no-action intent must advertise abstention");
  assert.deepEqual(noAction?.steps, [], "no-action intent must not create executable plan steps");
}

const explicit = IntentInterpreter.interpret("fs_list /memory", registry);
assert.equal(explicit?.action.tool, "fs_list");
assert.equal(explicit?.action.args, "/memory");

// Mentioning discussion as part of an operational request must not suppress it.
const searchAndDiscuss = IntentInterpreter.interpret(
  "Search my local notes for quorum lease and discuss the findings.",
  registry
);
assert.equal(searchAndDiscuss?.kind, "local_search");
assert.equal(searchAndDiscuss?.action?.tool, "fs_search");
assert.equal(searchAndDiscuss?.action?.args, "quorum lease and discuss the findings");

// A negative instruction for one operation must not veto a separate
// affirmative operation elsewhere in the same user request.
const searchWithoutDiagnostics = IntentInterpreter.interpret(
  "Do not run diagnostics, but search my local notes for quorum lease.",
  registry
);
assert.equal(searchWithoutDiagnostics?.kind, "local_search");
assert.equal(searchWithoutDiagnostics?.action?.tool, "fs_search");
assert.equal(searchWithoutDiagnostics?.action?.args, "quorum lease");

const calculateWithoutUpdating = IntentInterpreter.interpret(
  "Do not update the live plan; calculate 17 * 19.",
  registry
);
assert.equal(calculateWithoutUpdating?.kind, "math");
assert.equal(calculateWithoutUpdating?.action?.tool, "math_eval");
assert.equal(calculateWithoutUpdating?.action?.args, "17 * 19");

// A comma-bounded negative clause must preserve the separate affirmative action.
const searchAfterNegativeComma = IntentInterpreter.interpret(
  "Do not run diagnostics, but search my local notes for quorum lease.",
  registry
);
assert.equal(searchAfterNegativeComma?.kind, "local_search");
assert.equal(searchAfterNegativeComma?.action?.tool, "fs_search");
assert.equal(searchAfterNegativeComma?.action?.args, "quorum lease");

// A contrasting clause introduced by "but" remains an affirmative operation
// even when the user omits a comma.
const searchAfterNegativeBut = IntentInterpreter.interpret(
  "Do not run diagnostics but search my local notes for quorum lease.",
  registry
);
assert.equal(searchAfterNegativeBut?.kind, "local_search");
assert.equal(searchAfterNegativeBut?.action?.tool, "fs_search");
assert.equal(searchAfterNegativeBut?.action?.args, "quorum lease");





console.log(JSON.stringify({
  test: "shared intent interpreter contract",
  total: cases.length,
  passed: report.length,
  explicitInvocationPassed: true,
  unknownIntentFallsThrough: true,
  cases: report
}, null, 2));
