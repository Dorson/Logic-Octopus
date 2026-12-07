import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4183";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.SEMANTIC_FALLBACK_REPORT ||
  "artifacts/tool-routing/semantic-fallback-browser-ab.json";

const cases = [
  {
    id: "abductive-cause",
    prompt: "Find the most plausible cause of a pressure drop by tracing causal links backward from the observed effect.",
    expectedTool: "bit_abductive_reason"
  },
  {
    id: "swarm-knowledge-delta",
    prompt: "Compare the knowledge held by this instance with the other nodes' shared view of the same subject.",
    expectedTool: "bit_swarm_delta"
  },
  {
    id: "episodic-memory-recall",
    prompt: "Bring forward memories of earlier discussions in which I explained the project direction.",
    expectedTool: "memory_recall"
  },
  {
    id: "long-horizon-plan-status",
    prompt: "Show progress and expected free energy for the current long-range task hierarchy.",
    expectedTool: "plan_status"
  },
  {
    id: "adapt-goal-hierarchy",
    prompt: "Rework active subgoals after newly discovered friction changes the dependencies.",
    expectedTool: "plan_adapt"
  },
  {
    id: "graph-bridge-bottleneck",
    prompt: "Identify the bridge concepts whose removal would split the knowledge network into separate regions.",
    expectedTool: "bit_structural_bottleneck"
  },
  {
    id: "concept-overlap",
    prompt: "Estimate how much two conceptual representations overlap by using intersection divided by union.",
    expectedTool: "bit_jaccard"
  },
  {
    id: "sensory-state-sweep",
    prompt: "Take a rapid survey of incoming sensory signals from the surroundings and the internal state.",
    expectedTool: "bit_sensory_sweep"
  }
];

async function probe(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(180000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted),
    null,
    { timeout: 180000 }
  );

  const observations = await page.evaluate(async testCases => {
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}
    const { SDR } = await import("/src/structs.js");

    return testCases.map(testCase => {
      const intent = typeof agent.toolAffordances?.interpretIntent === "function"
        ? agent.toolAffordances.interpretIntent(testCase.prompt)
        : null;
      const action = agent.actionStream.groundGoalToAction(testCase.prompt, null) || null;
      const querySDR = SDR.simHash(testCase.prompt);
      const candidates = agent.ToolForge.findRelevantTools(querySDR, 8).map(name => {
        const tool = agent.ToolForge.registry.get(name);
        return {
          name,
          description: tool?.desc || "",
          type: tool?.type || null,
          efficacy: Number.isFinite(tool?.efficacy) ? tool.efficacy : null,
          uses: Number.isFinite(tool?.uses) ? tool.uses : null
        };
      });
      SDR.release(querySDR);
      return {
        id: testCase.id,
        prompt: testCase.prompt,
        expectedTool: testCase.expectedTool,
        expectedToolRegistered: agent.ToolForge.registry.has(testCase.expectedTool),
        deterministicIntent: intent ? {
          kind: intent.kind || null,
          actionTool: intent.action?.tool || null
        } : null,
        action: action ? {
          tool: action.tool || null,
          args: action.args == null ? "" : String(action.args),
          confidence: Number.isFinite(action.confidence) ? action.confidence : null,
          rationale: action.rationale || null,
          abstained: Boolean(action.abstained || action.needsClarification)
        } : null,
        candidateNames: candidates.map(item => item.name),
        candidates
      };
    });
  }, cases);

  await page.close();
  return { build, observations, pageErrors };
}

function summarize(run) {
  const observations = run.observations.map(item => ({
    ...item,
    deterministicParserBypassed: item.deterministicIntent === null,
    semanticFallbackUsed: Boolean(item.action?.rationale?.toLowerCase().includes("semantic lsh")),
    selectedCorrectly: item.action?.tool === item.expectedTool,
    expectedInTop8: item.candidateNames.includes(item.expectedTool)
  }));
  const total = observations.length;
  return {
    build: run.build,
    total,
    registeredTargets: observations.filter(item => item.expectedToolRegistered).length,
    deterministicParserBypassed: observations.filter(item => item.deterministicParserBypassed).length,
    semanticFallbackUsed: observations.filter(item => item.semanticFallbackUsed).length,
    selectedCorrect: observations.filter(item => item.selectedCorrectly).length,
    selectedAccuracy: total ? observations.filter(item => item.selectedCorrectly).length / total : 0,
    top8Recall: total ? observations.filter(item => item.expectedInTop8).length / total : 0,
    abstentions: observations.filter(item => item.action?.abstained).length,
    pageErrors: run.pageErrors,
    observations
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baselineRaw = await probe(browser, "baseline", baselineUrl);
  const candidateRaw = await probe(browser, "candidate", candidateUrl);
  const baseline = summarize(baselineRaw);
  const candidate = summarize(candidateRaw);
  const gates = {
    allTargetsRegisteredInBothBuilds:
      baseline.registeredTargets === cases.length && candidate.registeredTargets === cases.length,
    allPromptsBypassDeterministicParser:
      baseline.deterministicParserBypassed === cases.length &&
      candidate.deterministicParserBypassed === cases.length,
    semanticFallbackActuallyExercised:
      baseline.semanticFallbackUsed === cases.length &&
      candidate.semanticFallbackUsed === cases.length,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };
  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app diagnostic for eight semantic-only tool requests. The deterministic intent parser must abstain on every prompt; the report records the fallback action, raw candidate order and selection accuracy without invoking tools.",
    baseline,
    candidate,
    gates,
    diagnosticComplete: Object.values(gates).every(Boolean)
  };
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.diagnosticComplete) process.exitCode = 1;
} finally {
  await browser.close();
}
