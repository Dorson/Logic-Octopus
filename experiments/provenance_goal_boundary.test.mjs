import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  extractCanonicalTopic,
  TELEMETRY_TOOLS,
} from "../src/cognition/ProvenanceGate.js";

test("registered sensory and browser audit tools are classified as telemetry", () => {
  assert.equal(TELEMETRY_TOOLS.has("bit_sensory_sweep"), true);
  assert.equal(TELEMETRY_TOOLS.has("bit_browser_audit"), true);
  assert.equal(TELEMETRY_TOOLS.has("fs_list"), true);
});

test("synthetic goal variants retain the same canonical topic", () => {
  const variants = [
    "Integrate the memory consolidation gates within thermodynamics",
    "Reconcile the causal dependency bindings across thermodynamics",
    "Synthesize the epistemic boundary conditions for thermodynamics",
  ];
  const canonical = variants.map(extractCanonicalTopic);
  assert.deepEqual(canonical, ["thermodynamics", "thermodynamics", "thermodynamics"]);
});

test("GoalManager freezes canonical intent before MDL rewriting", async () => {
  const source = await readFile(
    new URL("../src/cognition/GoalManager.js", import.meta.url),
    "utf8"
  );
  const canonical = source.indexOf("const canonicalTopic = extractCanonicalTopic(description);");
  const mdlRewrite = source.indexOf("BitwiseActiveInference.evaluateMDLExpression(description)");
  assert.ok(canonical >= 0);
  assert.ok(mdlRewrite > canonical, "canonical identity must be derived before display-text compaction");
  assert.match(source, /canonicalTopic,\s*isSyntheticGoal,/);
});

test("a candidate evicted by the active-goal capacity limit is rejected before downstream effects", async () => {
  const source = await readFile(
    new URL("../src/cognition/GoalManager.js", import.meta.url),
    "utf8"
  );
  const createdGoal = source.indexOf("const createdGoal = this.goals.find((goal) => goal.id === id);");
  const reject = source.indexOf("if (!createdGoal)", createdGoal);
  const rejectReturn = source.indexOf("return null;", reject);
  const notify = source.indexOf("notifyCortexesForStoredGoal(this.agent, createdGoal)", createdGoal);
  const save = source.indexOf("this.requestSave();", createdGoal);
  const taskEnqueue = source.indexOf("this.enqueueTask(description, grounded.tool, grounded.args)", createdGoal);

  assert.ok(createdGoal >= 0);
  assert.ok(reject > createdGoal);
  assert.ok(rejectReturn > reject);
  assert.ok(notify > rejectReturn, "a rejected candidate cannot trigger peer-cortex review");
  assert.ok(save > rejectReturn, "a rejected candidate cannot request persistence");
  assert.ok(taskEnqueue > rejectReturn, "a rejected candidate cannot enqueue a tool task");
  assert.match(source, /parentGoal\.subGoals = parentGoal\.subGoals\.filter/);
});

test("filesystem paths and bare web URLs are not semantic graph insertions", async () => {
  const source = await readFile(
    new URL("../src/engine/ActionStreamEngine.js", import.meta.url),
    "utf8"
  );
  const start = source.indexOf("  _ingestEmpiricalActionOutcome(task,");
  const end = source.indexOf("  async stepActionStreamCycle()", start);
  assert.ok(start >= 0 && end > start);
  const body = source.slice(start, end);

  assert.doesNotMatch(body, /graph\.add\(\s*trimmed/);
  assert.doesNotMatch(body, /graph\.add\(\s*url/);
  assert.match(body, /episodicMemory\.recordEpisode/);
  assert.match(body, /fm\.learnTransition/);
  assert.match(body, /fm\.trainTransition/);
});
