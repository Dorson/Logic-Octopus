import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const candidateRoot = process.cwd();
const baselineRoot = path.resolve(process.env.BASELINE_ROOT || "../Logic-Octopus-baseline");
const baselineSha = process.env.BASELINE_SHA || "unknown";
const reportPath = process.env.TOOL_GROUNDING_REPORT ||
  "artifacts/tool-grounding/action-tool-grounding-ab.json";
const samples = Math.max(7, Number(process.env.TOOL_GROUNDING_SAMPLES || 7));
const harnessRelative = "experiments/__tool_grounding_harness.html";
const harnessHtml = "<!doctype html><html><head><meta charset='utf-8'><title>Action tool grounding A/B</title></head><body>Ready</body></html>";

const tasks = [
  {
    id: "web-search",
    prompt: "Use encyclopedic knowledge and internal cognitive graph sources to explore how HNSW indexing works.",
    expected: "web_search",
    distractor: "env_explore",
    context: "retrieve reliable knowledge and research sources"
  },
  {
    id: "web-fetch",
    prompt: "Extract semantic text content from a public URL for downstream analysis.",
    expected: "web_fetch",
    distractor: "web_search"
  },
  {
    id: "math-evaluation",
    prompt: "Evaluate this mathematical expression: (812 * 37) / 4",
    expected: "math_eval",
    distractor: "web_search",
    context: "numerical calculation and quantitative reasoning"
  },
  {
    id: "environment-metrics",
    prompt: "Return metrics from the current execution environment, including host and runtime state.",
    expected: "env_explore",
    distractor: "web_fetch"
  },
  {
    id: "self-diagnostics",
    prompt: "Detect infinite loops, freezes, and memory integrity issues across internal program components.",
    expected: "self_test_run",
    distractor: "env_explore"
  },
  {
    id: "workspace-search",
    prompt: "Locate matching text snippets for a term across every file in the virtual filesystem.",
    expected: "fs_search",
    distractor: "web_search"
  },
  {
    id: "episodic-recall",
    prompt: "Retrieve past natural-language experiences from episodic memory logs stored in the virtual filesystem.",
    expected: "memory_recall",
    distractor: "fs_search"
  },
  {
    id: "episodic-record",
    prompt: "Persist a new natural-language insight into the episodic memory log for later reflection.",
    expected: "memory_record",
    distractor: "fs_write"
  },
  {
    id: "swarm-consensus",
    prompt: "Obtain a concept consensus from connected swarm peers and return their shared result.",
    expected: "hive_mind_resonance",
    distractor: "web_search"
  }
];

const intentControls = [
  { id: "write-note-vfs", prompt: "Persist a new note as a stored text document in the virtual filesystem for future reference.", expected: "fs_write" },
  { id: "save-note-document", prompt: "Save this note to a new document so it can be used later.", expected: "fs_write" },
  { id: "write-note-workspace", prompt: "Write a concise note into the workspace file store.", expected: "fs_write" },
  { id: "store-findings-file", prompt: "Store these findings in a text file for future reference.", expected: "fs_write" },
  { id: "create-note-file", prompt: "Create a new note file and preserve this insight.", expected: "fs_write" },
  { id: "inspect-dom", prompt: "Inspect the current interface and list visible DOM elements.", expected: "UI_inspect" },
  { id: "summarize-dom", prompt: "Summarize the key DOM controls and status badges on screen.", expected: "UI_inspect" },
  { id: "review-ui-status", prompt: "Review the UI and report the active status indicators.", expected: "UI_inspect" },
  { id: "list-interface-elements", prompt: "List key interface elements and visible controls.", expected: "UI_inspect" },
  { id: "audit-application-ui", prompt: "Audit the application user interface and its controls.", expected: "UI_inspect" }
];

const directControls = [
  { id: "explicit-file-read", prompt: "Read file /memory/scratchpad.txt", expected: "fs_read" },
  { id: "explicit-calculation", prompt: "Calculate 14 * 3", expected: "math_eval" },
  { id: "explicit-web-search", prompt: "Search for HNSW nearest-neighbor indexing", expected: "web_search" }
];

async function prepareRoot(root) {
  await fs.access(path.join(root, "src/engine/ActionStreamEngine.js"));
  const file = path.join(root, harnessRelative);
  await fs.writeFile(file, harnessHtml);
  return file;
}

function startVite(root, port) {
  const viteCli = path.join(root, "node_modules/vite/bin/vite.js");
  const child = spawn(process.execPath, [
    viteCli, "--host", "127.0.0.1", "--port", String(port), "--strictPort"
  ], {
    cwd: root,
    stdio: "ignore",
    env: { ...process.env, NODE_ENV: "development" }
  });
  return { child, origin: "http://127.0.0.1:" + port };
}

async function waitForServer(server) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.child.exitCode !== null) {
      throw new Error("Vite exited with code " + server.child.exitCode + " at " + server.origin);
    }
    try {
      const response = await fetch(server.origin + "/" + harnessRelative);
      if (response.ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error("Vite server did not become ready at " + server.origin);
}

async function probeSample(browser, build, server, sample) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(server.origin + "/" + harnessRelative, {
    waitUntil: "domcontentloaded",
    timeout: 60000
  });

  const result = await page.evaluate(async ({ tasks, intentControls, directControls }) => {
    const [
      { ActionStreamEngine },
      { ToolForge },
      { SDR },
      { registerFSTools },
      { registerMathTools },
      { registerWebTools },
      { registerSelfTestTools },
      { registerSwarmTools }
    ] = await Promise.all([
      import("/src/engine/ActionStreamEngine.js"),
      import("/src/ToolForge.js"),
      import("/src/core/structs.js"),
      import("/src/tools/FSTools.js"),
      import("/src/tools/MathTools.js"),
      import("/src/tools/WebTools.js"),
      import("/src/tools/SelfTestTools.js"),
      import("/src/tools/SwarmTools.js")
    ]);

    // Register the actual production tools and descriptions without executing
    // their functions or starting the full autonomous agent.
    const realToolRegistry = new Map();
    const fixtureForge = {
      _nat(name, fn, desc, argsDef, preConditions, postConditions, category) {
        realToolRegistry.set(name, {
          name, fn, desc, argsDef, preConditions, postConditions, category,
          type: "native", uses: 0, successes: 0, failures: 0, efficacy: 1.0
        });
      }
    };
    registerFSTools(fixtureForge);
    registerMathTools(fixtureForge);
    registerWebTools(fixtureForge);
    registerSelfTestTools(fixtureForge);
    registerSwarmTools(fixtureForge);

    const previousRegistry = ToolForge.registry;
    const previousFindRelevantTools = ToolForge.findRelevantTools;
    ToolForge.registry = realToolRegistry;
    const engine = new ActionStreamEngine(null);

    try {
      const fallbackResults = [];
      for (const task of tasks) {
        // Hold the retriever's shortlist constant across baseline and candidate.
        // This isolates the final reranking stage being changed in this experiment.
        ToolForge.findRelevantTools = () => [
          "fs_read",
          task.expected,
          task.distractor
        ];
        const contextSDR = task.context ? SDR.simHash(task.context) : null;
        const startedAt = performance.now();
        const grounded = engine.groundGoalToAction(task.prompt, contextSDR);
        const elapsedMs = performance.now() - startedAt;
        if (contextSDR) SDR.release(contextSDR);

        fallbackResults.push({
          id: task.id,
          prompt: task.prompt,
          expected: task.expected,
          selected: grounded.tool,
          correct: grounded.tool === task.expected,
          confidence: Number(grounded.confidence || 0),
          rationale: grounded.rationale || "",
          elapsedMs,
          usedSemanticFallback: String(grounded.rationale || "").toLowerCase().includes("semantic")
        });
      }

      const intentResults = [];
      for (const control of intentControls) {
        const startedAt = performance.now();
        const grounded = engine.groundGoalToAction(control.prompt, null);
        intentResults.push({
          id: control.id,
          prompt: control.prompt,
          expected: control.expected,
          selected: grounded.tool,
          correct: grounded.tool === control.expected,
          confidence: Number(grounded.confidence || 0),
          rationale: grounded.rationale || "",
          elapsedMs: performance.now() - startedAt
        });
      }

      ToolForge.findRelevantTools = () => ["fs_read", "web_search", "math_eval"];
      const directResults = [];
      for (const control of directControls) {
        const grounded = engine.groundGoalToAction(control.prompt, null);
        directResults.push({
          id: control.id,
          expected: control.expected,
          selected: grounded.tool,
          correct: grounded.tool === control.expected,
          rationale: grounded.rationale || ""
        });
      }

      return {
        fallbackResults,
        intentResults,
        directResults,
        availableFixtureTools: Array.from(realToolRegistry.keys())
      };
    } finally {
      ToolForge.findRelevantTools = previousFindRelevantTools;
      ToolForge.registry = previousRegistry;
    }
  }, { tasks, intentControls, directControls });

  await page.close();
  return { build, sample, ...result, pageErrors };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

function summarize(rows) {
  const fallback = rows.flatMap(row => row.fallbackResults);
  const intent = rows.flatMap(row => row.intentResults);
  const direct = rows.flatMap(row => row.directResults);
  const fallbackCount = fallback.length;
  const directCount = direct.length;
  const latencies = fallback.map(row => row.elapsedMs);
  const byTask = {};
  for (const task of tasks) {
    const taskRows = fallback.filter(row => row.id === task.id);
    byTask[task.id] = {
      expected: task.expected,
      correctSamples: taskRows.filter(row => row.correct).length,
      samples: taskRows.length,
      selectedTools: taskRows.map(row => row.selected)
    };
  }
  return {
    samples: rows.length,
    taskCasesPerSample: tasks.length,
    fallbackSelections: fallbackCount,
    correctFallbackSelections: fallback.filter(row => row.correct).length,
    fallbackAccuracy: fallback.filter(row => row.correct).length / Math.max(1, fallbackCount),
    intentRouting: {
      correct: intent.filter(row => row.correct).length,
      total: intent.length,
      accuracy: intent.filter(row => row.correct).length / Math.max(1, intent.length),
      fsWriteAccuracy: intent.filter(row => row.expected === "fs_write" && row.correct).length / Math.max(1, intent.filter(row => row.expected === "fs_write").length),
      uiInspectAccuracy: intent.filter(row => row.expected === "UI_inspect" && row.correct).length / Math.max(1, intent.filter(row => row.expected === "UI_inspect").length),
      selectedByTool: {
        fs_write: intent.filter(row => row.selected === "fs_write").length,
        UI_inspect: intent.filter(row => row.selected === "UI_inspect").length
      }
    },
    fsReadBiasSelections: fallback.filter(row => row.selected === "fs_read").length,
    semanticFallbackCount: fallback.filter(row => row.usedSemanticFallback).length,
    intentRouting: {
      correct: intent.filter(row => row.correct).length,
      total: intent.length,
      accuracy: intent.filter(row => row.correct).length / Math.max(1, intent.length),
      fsWriteAccuracy: intent.filter(row => row.expected === "fs_write" && row.correct).length / Math.max(1, intent.filter(row => row.expected === "fs_write").length),
      uiInspectAccuracy: intent.filter(row => row.expected === "UI_inspect" && row.correct).length / Math.max(1, intent.filter(row => row.expected === "UI_inspect").length),
      byIntent: Object.fromEntries(intentControls.map(control => [control.id, {
        expected: control.expected,
        correctSamples: intent.filter(row => row.id === control.id && row.correct).length,
        samples: intent.filter(row => row.id === control.id).length,
        selectedTools: intent.filter(row => row.id === control.id).map(row => row.selected)
      }]))
    },
    directControls: {
      correct: direct.filter(row => row.correct).length,
      total: directCount,
      accuracy: direct.filter(row => row.correct).length / Math.max(1, directCount)
    },
    latencyMs: {
      medianPerSelection: median(latencies),
      p95PerSelection: [...latencies].sort((a, b) => a - b)[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)] ?? null
    },
    byTask,
    pageErrors: rows.flatMap(row => row.pageErrors)
  };
}

const harnessFiles = [];
let baselineServer;
let candidateServer;
let browser;
try {
  harnessFiles.push(await prepareRoot(baselineRoot));
  harnessFiles.push(await prepareRoot(candidateRoot));
  baselineServer = startVite(baselineRoot, 4173);
  candidateServer = startVite(candidateRoot, 4174);
  await Promise.all([waitForServer(baselineServer), waitForServer(candidateServer)]);
  browser = await chromium.launch({ headless: true });

  const baselineResults = [];
  const candidateResults = [];
  for (let sample = 0; sample < samples; sample++) {
    const runs = sample % 2 === 0
      ? [
          () => probeSample(browser, "baseline", baselineServer, sample),
          () => probeSample(browser, "candidate", candidateServer, sample)
        ]
      : [
          () => probeSample(browser, "candidate", candidateServer, sample),
          () => probeSample(browser, "baseline", baselineServer, sample)
        ];
    const pair = await Promise.all(runs.map(run => run()));
    for (const row of pair) {
      (row.build === "baseline" ? baselineResults : candidateResults).push(row);
    }
  }

  const baselineSummary = summarize(baselineResults);
  const candidateSummary = summarize(candidateResults);
  const gates = {
    baselinePrefixBiasIsReproduced:
      baselineSummary.fallbackAccuracy <= 0.35 &&
      baselineSummary.fsReadBiasSelections >= Math.ceil(samples * tasks.length * 0.65),
    candidateSemanticAccuracyIsHigh:
      candidateSummary.fallbackAccuracy >= 0.80,
    baselineFailsWorkspaceAndUIIntent:
      baselineSummary.intentRouting.accuracy <= 0.2,
    candidateRoutesWorkspaceAndUIIntents:
      candidateSummary.intentRouting.accuracy === 1,
    candidateImprovesExactToolSelection:
      candidateSummary.fallbackAccuracy >= baselineSummary.fallbackAccuracy + 0.45,
    directToolPatternsArePreserved:
      baselineSummary.directControls.accuracy === 1 &&
      candidateSummary.directControls.accuracy === 1,
    candidateRerankingLatencyIsBounded:
      candidateSummary.latencyMs.medianPerSelection <= 5 &&
      candidateSummary.latencyMs.p95PerSelection <= 15,
    noBrowserPageErrors:
      [...baselineResults, ...candidateResults].every(row => row.pageErrors.length === 0)
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baselineCommit: baselineSha,
    candidateCommit: process.env.GITHUB_SHA || "local",
    design: "Paired Chromium A/B of the actual ActionStreamEngine.groundGoalToAction() method with production tool-registration modules and descriptions. The semantic retriever shortlist is held constant for both builds so the experiment isolates the final reranking stage. Nine semantic-fallback tasks, ten natural-language intent-routing paraphrases for workspace writes and UI inspection, and three direct-invocation controls are run seven times each. This does not measure LSH candidate recall or live external tool execution.",
    baseline: baselineSummary,
    candidate: candidateSummary,
    improvement: {
      accuracyPointGain: Number(((candidateSummary.fallbackAccuracy - baselineSummary.fallbackAccuracy) * 100).toFixed(1)),
      additionalCorrectSelections: candidateSummary.correctFallbackSelections - baselineSummary.correctFallbackSelections,
      falseFileReadSelectionsAvoided: baselineSummary.fsReadBiasSelections - candidateSummary.fsReadBiasSelections
    },
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    raw: { baseline: baselineResults, candidate: candidateResults }
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: baselineSummary,
    candidate: candidateSummary,
    improvement: report.improvement,
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[action-tool-grounding-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  for (const server of [baselineServer, candidateServer]) {
    if (server && server.child && server.child.exitCode === null) {
      server.child.kill("SIGTERM");
    }
  }
  for (const file of harnessFiles) await fs.rm(file, { force: true }).catch(() => {});
}
