import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  validateToolArguments,
  formatMissingToolArguments,
} from "../src/cognition/ToolArgumentContract.js";
import { registerLogicTools } from "../src/tools/LogicTools.js";
import { extractCanonicalTopic, extractMaskHierarchyQuery } from "../src/cognition/ProvenanceGate.js";

test("zero-argument tools remain invocable without a schema", () => {
  assert.equal(validateToolArguments({}, "").valid, true);
  assert.equal(validateToolArguments({ argsDef: [] }, "").valid, true);
});

test("single required arguments reject blanks and accept grounded text", () => {
  const tool = { argsDef: [{ name: "conceptOrEvent", type: "string" }] };
  const missing = validateToolArguments(tool, "  ");
  assert.equal(missing.valid, false);
  assert.deepEqual(missing.missing, ["conceptOrEvent"]);
  assert.equal(validateToolArguments(tool, "heat transfer").valid, true);
});

test("multi-argument tools require every field and explicit pipe separation", () => {
  const tool = { argsDef: [{ name: "concept1" }, { name: "concept2" }] };
  assert.equal(validateToolArguments(tool, "").valid, false);
  assert.deepEqual(validateToolArguments(tool, "heat").missing, ["concept2"]);
  assert.deepEqual(validateToolArguments(tool, "heat |").missing, ["concept2"]);
  assert.equal(validateToolArguments(tool, "heat | oxygen").valid, true);
});

test("optional and defaulted fields do not become false blockers", () => {
  const tool = {
    argsDef: [
      { name: "subject" },
      { name: "predicate", required: false },
      { name: "limit", default: 10 },
    ],
  };
  assert.equal(validateToolArguments(tool, "causal graph").valid, true);
});

test("missing-argument faults identify the exact unsatisfied fields", () => {
  const check = validateToolArguments(
    { argsDef: [{ name: "subject" }, { name: "predicate" }] },
    "x",
  );
  assert.match(formatMissingToolArguments("nars_query", check), /predicate/);
});

function nativeRegistration(source, toolName) {
  const marker = `    "${toolName}",`;
  const nameIndex = source.indexOf(marker);
  assert.ok(nameIndex >= 0, `missing native tool registration: ${toolName}`);
  const start = source.lastIndexOf("  forge._nat(", nameIndex);
  const end = source.indexOf("\n  );", nameIndex);
  assert.ok(start >= 0 && end > start, `could not isolate registration: ${toolName}`);
  return source.slice(start, end);
}

test("production-observed argument-taking tools declare required argument contracts", async () => {
  const source = await readFile(
    new URL("../src/tools/LogicTools.js", import.meta.url),
    "utf8",
  );
  const contracts = {
    assumption_verify_hypothesis: ["hypothesisStatement"],
    loopy_belief_propagation_cascade: ["conceptNameOrId"],
    reservoir_echo_state_step: ["conceptOrEvent"],
    analogy_blend_conceptual_spaces: ["concept1", "concept2"],
    pearl_d_separation_query: ["X", "Y"],
    nars_query: ["subject", "predicate"],
    bit_minhash_sim: ["text1", "text2"],
    bitwise_mask_hierarchy_apply: ["query"],
    fuzzy_logic_verifier: ["concept"],
    fuzzy_evaluate: ["concept"],
  };

  for (const [toolName, fields] of Object.entries(contracts)) {
    const block = nativeRegistration(source, toolName);
    for (const field of fields) {
      assert.match(block, new RegExp(`name:\\s*["']${field}["']`), `${toolName} must declare ${field}`);
    }
  }
});

test("live-feed tools declare all required inputs and reject their observed malformed calls", async () => {
  const source = await readFile(new URL("../src/tools/LogicTools.js", import.meta.url), "utf8");
  const contracts = {
    analogy_align_structure_mapping: ["baseConcepts", "targetConcepts"],
    bit_cluster: ["concept"],
    hopfield_associative_recall_energy: ["noisyQueryText"],
    resonator_factorize_scene: ["sceneConcept", "codebookX", "codebookY"],
    category_left_kan_extension: ["targetDomainObject", "functorFBridge", "functorKBridge"],
    affective_evaluate_somatic_congruence: ["conceptOrStatement"],
    abductive_disentangle: ["treatment", "outcome", "premise"],
  };
  for (const [toolName, fields] of Object.entries(contracts)) {
    const block = nativeRegistration(source, toolName);
    for (const field of fields) {
      assert.match(block, new RegExp(`name:\\s*["']${field}["']`), `${toolName} must declare ${field}`);
    }
  }
  const abductive = nativeRegistration(source, "abductive_disentangle");
  assert.match(abductive, /name:\s*["']premise["'][^}]*required:\s*false/);

  const cases = [
    { fields: [{ name: "baseConcepts" }, { name: "targetConcepts" }], bad: ["", "base"], good: "base | target" },
    { fields: [{ name: "concept" }], bad: [""], good: "thermal conductivity" },
    { fields: [{ name: "noisyQueryText" }], bad: [""], good: "noisy memory cue" },
    { fields: [{ name: "sceneConcept" }, { name: "codebookX" }, { name: "codebookY" }], bad: ["scene", "scene | roles"], good: "scene | roles | fillers" },
    { fields: [{ name: "targetDomainObject" }, { name: "functorFBridge" }, { name: "functorKBridge" }], bad: ["object", "object | F"], good: "object | F | K" },
    { fields: [{ name: "conceptOrStatement" }], bad: [""], good: "hypothesis statement" },
    { fields: [{ name: "treatment" }, { name: "outcome" }, { name: "premise", required: false }], bad: ["", "treatment"], good: "treatment | outcome" },
  ];
  for (const fixture of cases) {
    for (const args of fixture.bad) assert.equal(validateToolArguments({ argsDef: fixture.fields }, args).valid, false);
    assert.equal(validateToolArguments({ argsDef: fixture.fields }, fixture.good).valid, true);
  }
});

test("mask hierarchy query extraction requires explicit operation intent and target", () => {
  assert.equal(
    extractMaskHierarchyQuery("Apply mask hierarchy to heat transfer"),
    "heat transfer",
  );
  assert.equal(
    extractMaskHierarchyQuery("Advance goal: Use the multi-layer mask hierarchy on supply chain risk."),
    "supply chain risk",
  );
  assert.equal(
    extractMaskHierarchyQuery("Filter thermal conductivity using mask hierarchy"),
    "thermal conductivity",
  );
  assert.equal(
    extractMaskHierarchyQuery("Use mask hierarchy to filter thermal conductivity"),
    "thermal conductivity",
  );

  assert.equal(extractMaskHierarchyQuery("Explore cognitive stability"), "");
  assert.equal(extractMaskHierarchyQuery("Analyze the mask hierarchy"), "");
  assert.equal(extractMaskHierarchyQuery("Apply the mask hierarchy to"), "");
  assert.equal(extractMaskHierarchyQuery("Apply mask hierarchy to something"), "");
});

test("mask hierarchy tasks recover only a topic grounded in the goal before dispatch", async () => {
  const actionStream = await readFile(
    new URL("../src/engine/ActionStreamEngine.js", import.meta.url),
    "utf8",
  );
  const provenance = await readFile(
    new URL("../src/cognition/ProvenanceGate.js", import.meta.url),
    "utf8",
  );
  assert.match(actionStream, /task\.tool === "bitwise_mask_hierarchy_apply"/);
  assert.match(actionStream, /_generateDefaultArgsForTool\(task\.tool, argumentContext\.toLowerCase\(\)\)/);
  assert.match(actionStream, /if \(tool === "bitwise_mask_hierarchy_apply"\)[\s\S]*?extractMaskHierarchyQuery\(textLower\)/);
  assert.match(provenance, /export function extractMaskHierarchyQuery\(text\)/);
});

test("ToolForge validates arguments before changing active tool or invoking a handler", async () => {
  const source = await readFile(new URL("../src/ToolForge.js", import.meta.url), "utf8");
  const validationIndex = source.indexOf("validateToolArguments(t, args)");
  const activeIndex = source.indexOf("this.activeTool = name", validationIndex);
  const invocationIndex = source.indexOf("await t.fn(args", validationIndex);
  assert.ok(validationIndex >= 0 && activeIndex > validationIndex);
  assert.ok(invocationIndex > activeIndex);
  assert.match(source, /Syntax error/);
  assert.match(source, /Args required:/);
});

test("ActionStream filters ungroundable semantic candidates before ranking them", async () => {
  const source = await readFile(
    new URL("../src/engine/ActionStreamEngine.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /validateToolArguments\(toolObj, candidateArgs\)/);
  assert.match(source, /chosenArgs = candidateArgs/);
});

test("ActionStream withholds ungroundable tasks without creating a retry loop", async () => {
  const source = await readFile(
    new URL("../src/engine/ActionStreamEngine.js", import.meta.url),
    "utf8",
  );
  const cycleStart = source.indexOf("async executeActionStream(task");
  const preflightIndex = source.indexOf("validateToolArguments(toolDefinition, task.args)", cycleStart);
  const dispatchIndex = source.indexOf("ToolForge.use(task.tool", cycleStart);
  assert.ok(cycleStart >= 0 && preflightIndex > cycleStart && dispatchIndex > preflightIndex);
  assert.match(source, /const isUsageError =/);
  assert.match(source, /const MAX_ACTION_TASK_RETRIES = 1/);
  assert.match(source, /retryCount < MAX_ACTION_TASK_RETRIES/);
  assert.match(source, /const structuralFault =/);
  assert.match(source, /const retryDescription = normalizeTaskDescription\(task\.desc\)/);
  assert.match(source, /retryCount \+ 1/);
  assert.doesNotMatch(source, /\x60Retry: \$\{task\.desc\}\x60/);
  assert.match(source, /suspensionReason = reason/);
  assert.match(source, /suspendGoalForArgumentBlock\("missing_required_tool_arguments", argumentValidation\.missing\)/);
  assert.match(source, /suspendGoalForArgumentBlock\("tool_handler_rejected_arguments"/);
  assert.ok(source.includes('withheldResult.replace(/^Fault: /, ""'));
});

test("a later duplicate goal can reactivate an argument-blocked goal", async () => {
  const source = await readFile(
    new URL("../src/cognition/GoalManager.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /g\.suspended = false/);
  assert.match(source, /if \(goal\.suspended\) continue/);
});


test("fuzzy evaluation and verification withhold empty concepts before graph lookup", async () => {
  const source = await readFile(new URL("../src/tools/LogicTools.js", import.meta.url), "utf8");
  const evaluation = nativeRegistration(source, "fuzzy_evaluate");
  const verification = nativeRegistration(source, "fuzzy_logic_verifier");

  for (const block of [evaluation, verification]) {
    assert.match(block, /name:\s*["']concept["']/);
    assert.equal(validateToolArguments({ argsDef: [{ name: "concept" }] }, "").valid, false);
    assert.equal(validateToolArguments({ argsDef: [{ name: "concept" }] }, "heat").valid, true);
  }
  assert.match(evaluation, /if \(!concept\)/);
  assert.match(evaluation, /Fault: Missing required argument 'concept'/);
  assert.match(verification, /Concept name required/);
  assert.match(verification, /typeof args === "string" \? args\.trim\(\)\.toLowerCase\(\) : ""/,
    "the verifier must reject missing and non-string input without throwing");
  const verificationGuardIndex = verification.indexOf("if (!concept)");
  const verificationCallIndex = verification.indexOf("BitwiseFuzzyLogicGate.verifyFuzzyConsistencyAndRecalibrate");
  assert.ok(verificationGuardIndex >= 0 && verificationCallIndex > verificationGuardIndex,
    "blank concepts must be rejected before fuzzy verification or graph recalibration");
  const emptyGuardIndex = evaluation.indexOf("if (!concept)");
  const graphLookupIndex = evaluation.indexOf("forge.agent?.graph?.nodes?.get(Sys.hash(concept))");
  assert.ok(emptyGuardIndex >= 0 && graphLookupIndex > emptyGuardIndex,
    "blank concepts must be rejected before the graph is queried");
  assert.match(evaluation, /Concept \[\$\{concept\}\] is unknown/,
    "non-empty concepts absent from the graph should retain the ordinary unknown-concept response");
});


test("registered fuzzy tools safely reject missing and non-string concepts", () => {
  const registrations = new Map();
  const forge = {
    agent: { graph: { nodes: new Map() } },
    _nat(name, handler, description, argsDef) {
      registrations.set(name, { handler, argsDef });
    },
  };
  registerLogicTools(forge);

  const verifier = registrations.get("fuzzy_logic_verifier");
  const evaluator = registrations.get("fuzzy_evaluate");
  assert.ok(verifier && evaluator, "both fuzzy tools must register");
  assert.ok(verifier.argsDef.some(field => field.name === "concept"));
  assert.ok(evaluator.argsDef.some(field => field.name === "concept"));

  for (const invalid of [undefined, null, "", "  ", 42, {}]) {
    assert.match(verifier.handler(invalid), /Concept name required/);
    assert.match(evaluator.handler(invalid), /Missing required argument 'concept'/);
  }
});
