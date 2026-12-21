import test from "node:test";
import assert from "node:assert/strict";
import {
  copyFile,
  cp,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ActionStreamEngine as BaselineActionStreamEngine } from "../src/engine/ActionStreamEngine.js";
import { ToolForge as BaselineToolForge } from "../src/ToolForge.js";
import { KnowledgeManager as BaselineKnowledgeManager } from "../src/agent/KnowledgeManager.js";
import { CompositionalQAEngine as BaselineCompositionalQAEngine } from "../src/cognition/CompositionalQAEngine.js";
import { BitwiseGrammarClassifier as BaselineBitwiseGrammarClassifier } from "../src/cognition/BitwiseGrammarClassifier.js";
import { GraphManager as BaselineGraphManager } from "../src/memory/GraphManager.js";
import { DialogueManager as BaselineDialogueManager } from "../src/cognition/DialogueManager.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RETRY_PROBE_TOOL = "cognitive_mutation_retry_probe";

const originalSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = originalSetInterval(...args);
  handle?.unref?.();
  return handle;
};

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function makeRuntimeCopy() {
  const directory = await mkdtemp(path.join(tmpdir(), "logic-octopus-runtime-mutant-"));
  try {
    await cp(path.join(ROOT, "src"), path.join(directory, "src"), { recursive: true });
    // DataIngestor.js imports the checked-in JSZip vendor asset by relative path.
    // Copy required runtime vendor assets so imports resolve inside the isolated tree.
    await cp(path.join(ROOT, "vendor"), path.join(directory, "vendor"), { recursive: true });
    await copyFile(path.join(ROOT, "package.json"), path.join(directory, "package.json"));
    await symlink(path.join(ROOT, "node_modules"), path.join(directory, "node_modules"), "dir");
    return directory;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function loadActionModules(root, cacheKey = "") {
  const engine = await import(
    pathToFileURL(path.join(root, "src/engine/ActionStreamEngine.js")).href + cacheKey
  );
  const toolForge = await import(
    pathToFileURL(path.join(root, "src/ToolForge.js")).href + cacheKey
  );
  return {
    ActionStreamEngine: engine.ActionStreamEngine,
    ToolForge: toolForge.ToolForge,
  };
}

async function loadKnowledgeModules(root, cacheKey = "") {
  const [
    knowledge,
    qa,
    grammar,
    graph,
    dialogue,
  ] = await Promise.all([
    import(pathToFileURL(path.join(root, "src/agent/KnowledgeManager.js")).href + cacheKey),
    import(pathToFileURL(path.join(root, "src/cognition/CompositionalQAEngine.js")).href + cacheKey),
    import(pathToFileURL(path.join(root, "src/cognition/BitwiseGrammarClassifier.js")).href + cacheKey),
    import(pathToFileURL(path.join(root, "src/memory/GraphManager.js")).href + cacheKey),
    import(pathToFileURL(path.join(root, "src/cognition/DialogueManager.js")).href + cacheKey),
  ]);

  return {
    KnowledgeManager: knowledge.KnowledgeManager,
    CompositionalQAEngine: qa.CompositionalQAEngine,
    BitwiseGrammarClassifier: grammar.BitwiseGrammarClassifier,
    GraphManager: graph.GraphManager,
    DialogueManager: dialogue.DialogueManager,
  };
}

async function applyRuntimeMutation({ sourcePath, find, replace, loadModules, runGuard, baselineModules }) {
  const absoluteSourcePath = path.join(ROOT, sourcePath);
  const original = await readFile(absoluteSourcePath, "utf8");
  const originalHash = sha256(original);
  assert.equal(original.split(find).length - 1, 1, "mutation anchor must match exactly once: " + sourcePath);

  const mutantSource = original.replace(find, replace);
  assert.notEqual(sha256(mutantSource), originalHash, "mutation must change the copied source");

  const directory = await makeRuntimeCopy();
  try {
    const copiedSourcePath = path.join(directory, sourcePath);
    await writeFile(copiedSourcePath, mutantSource, "utf8");
    const cacheKey = "?cognitive-mutant=" + sha256(mutantSource);
    const mutantModules = await loadModules(directory, cacheKey);

    await assert.doesNotReject(
      () => Promise.resolve().then(() => runGuard(baselineModules)),
      "the pristine live runtime must satisfy the integration contract",
    );

    await assert.rejects(
      () => Promise.resolve().then(() => runGuard(mutantModules)),
      error => error?.code === "ERR_ASSERTION",
      "the live-path integration contract must detect the injected regression",
    );

    const trackedAfter = await readFile(absoluteSourcePath, "utf8");
    assert.equal(
      sha256(trackedAfter),
      originalHash,
      "the real tracked production source must remain unchanged",
    );

    return {
      sourcePath,
      originalSha256: originalHash,
      mutantSha256: sha256(mutantSource),
      status: "KILLED",
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function runActionRetryGuard(modules) {
  const taskQueue = [];
  const goal = {
    id: "goal-cognitive-mutation-retry",
    desc: "Explore logical context for [deficient]",
  };
  const goalManager = {
    goals: [goal],
    enqueueTask(...args) {
      taskQueue.push(args);
    },
    requestSave() {},
  };

  const previousTool = modules.ToolForge.registry.get(RETRY_PROBE_TOOL);
  const hadPreviousTool = modules.ToolForge.registry.has(RETRY_PROBE_TOOL);
  const previousUse = modules.ToolForge.use;

  modules.ToolForge.registry.set(RETRY_PROBE_TOOL, { argsDef: [] });
  modules.ToolForge.use = async () => "Fault: temporary synthetic failure";

  try {
    const engine = Object.create(modules.ActionStreamEngine.prototype);
    Object.assign(engine, {
      agent: { autoActCount: 0, metaprocess: { goalManager } },
      actionHistory: [],
      maxActionHistory: 32,
      actionStats: new Map(),
      totalActionsExecuted: 0,
      totalPrerequisitesLearned: 0,
      consecutiveUngroundedDeductions: 0,
      _isExecutingStream: false,
    });

    await engine.executeActionStream({
      tool: RETRY_PROBE_TOOL,
      args: "",
      desc: "Explore logical context for [deficient]",
      retryCount: 1,
      priority: 1,
    }, goal);

    assert.equal(taskQueue.length, 0, "a task at the retry limit must not be re-enqueued");
    assert.equal(goal.suspended, true, "the exhausted goal must be suspended");
    assert.equal(goal.suspensionReason, "action_retry_limit_exhausted");
  } finally {
    modules.ToolForge.use = previousUse;
    if (hadPreviousTool) modules.ToolForge.registry.set(RETRY_PROBE_TOOL, previousTool);
    else modules.ToolForge.registry.delete(RETRY_PROBE_TOOL);
  }
}

function createKnowledgeHarness(modules) {
  const classifier = new modules.BitwiseGrammarClassifier();
  const graph = new modules.GraphManager({
    grammar: { analyze: () => ({ structure: {} }) },
  });
  const agent = {
    graph,
    grammarClassifier: classifier,
    workingMemory: { nodes: new Map(), buffer: [] },
  };
  agent.qaEngine = new modules.CompositionalQAEngine(agent, undefined, classifier);
  agent.dialogue = new modules.DialogueManager(agent);
  agent.knowledge = new modules.KnowledgeManager(agent);
  return agent;
}

function runMemoryCorrectionGuard(modules) {
  const agent = createKnowledgeHarness(modules);
  try {
    const initialUnit = agent.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    const initialLocation = agent.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in the engine room.",
      0.8,
    );
    assert.equal(initialUnit?.stored, true);
    assert.equal(initialLocation?.stored, true);

    const correction = agent.knowledge.correctStructuredAssertion(
      "Correction: The obsidian anemometer measures airflow in meters per second.",
      0.9,
    );
    assert.equal(correction?.stored, true);

    const recall = agent.knowledge.answerQuestionFromMemory(
      "What does obsidian anemometer measure?",
    );
    assert.equal(recall?.measurementUnit, "meters per second");
    assert.equal(recall?.physicalLocation, "engine room",
      "correcting the unit must preserve the unrelated physical-location qualifier");
    assert.doesNotMatch(recall?.text || "", /knots/i,
      "the corrected unit must not retain the superseded value");
  } finally {
    agent.dialogue.destroy();
    agent.knowledge.destroy?.();
  }
}

test("live-path mutation 6: weakening the ActionStream retry budget is detected", async () => {
  const report = await applyRuntimeMutation({
    sourcePath: "src/engine/ActionStreamEngine.js",
    find: "const mayRetry = !isUsageError && !structuralFault && retryCount < MAX_ACTION_TASK_RETRIES;",
    replace: "const mayRetry = !isUsageError && !structuralFault && retryCount <= MAX_ACTION_TASK_RETRIES;",
    loadModules: loadActionModules,
    runGuard: runActionRetryGuard,
    baselineModules: {
      ActionStreamEngine: BaselineActionStreamEngine,
      ToolForge: BaselineToolForge,
    },
  });
  assert.equal(report.status, "KILLED");
});

test("live-path mutation 7: erasing unrelated memory qualifiers during correction is detected", async () => {
  const report = await applyRuntimeMutation({
    sourcePath: "src/agent/KnowledgeManager.js",
    find: "const removeQualifier = !sameObjectExists ||",
    replace: "const removeQualifier = true ||",
    loadModules: loadKnowledgeModules,
    runGuard: runMemoryCorrectionGuard,
    baselineModules: {
      KnowledgeManager: BaselineKnowledgeManager,
      CompositionalQAEngine: BaselineCompositionalQAEngine,
      BitwiseGrammarClassifier: BaselineBitwiseGrammarClassifier,
      GraphManager: BaselineGraphManager,
      DialogueManager: BaselineDialogueManager,
    },
  });
  assert.equal(report.status, "KILLED");
});
