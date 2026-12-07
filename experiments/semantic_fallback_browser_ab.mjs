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
    prompt: "Compare what other active nodes know about distributed consensus protocols with what this local instance knows.",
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
  },
  {
    id: "discussion-only",
    prompt: "I am thinking aloud about why long-term projects succeed or fail. Help me discuss the trade-offs before choosing an action.",
    expectedTool: null
  },
  {
    id: "general-explanation",
    prompt: "What is a useful way to think about building reliable systems when there is no immediate operation to perform?",
    expectedTool: null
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

      const registryEntries = Array.from(agent.ToolForge.registry.entries());
      const descScores = [];
      const enrichedScores = [];
      const enrichedHybridScores = [];
      for (const [name, tool] of registryEntries) {
        const descriptionProfile = tool?.desc || name;
        const argsProfile = Array.isArray(tool?.argsDef)
          ? tool.argsDef.map(arg => [arg?.name || "", arg?.desc || "", arg?.type || ""].join(" ")).join(" ")
          : "";
        const conditionProfile = [
          ...(Array.isArray(tool?.preConditions) ? tool.preConditions : []),
          ...(Array.isArray(tool?.postConditions) ? tool.postConditions : [])
        ].join(" ");
        const enrichedProfile = [
          name.replace(/[_:]+/g, " "),
          descriptionProfile,
          tool?.category || "",
          argsProfile,
          conditionProfile
        ].filter(Boolean).join(" ");

        const descriptionSDR = SDR.simHash(descriptionProfile);
        const enrichedSDR = SDR.simHash(enrichedProfile);
        try {
          descScores.push({
            name,
            score: querySDR.jaccard(descriptionSDR)
          });
          enrichedScores.push({
            name,
            score: querySDR.jaccard(enrichedSDR)
          });
          enrichedHybridScores.push({
            name,
            score: querySDR.hybridSimilarity(enrichedSDR, 0.5)
          });
        } finally {
          SDR.release(descriptionSDR);
          SDR.release(enrichedSDR);
        }
      }

      const byScore = list => list.sort((a, b) => b.score - a.score);
      byScore(descScores);
      byScore(enrichedScores);
      byScore(enrichedHybridScores);

      SDR.release(querySDR);
      return {
        id: testCase.id,
        prompt: testCase.prompt,
        expectedTool: testCase.expectedTool,
        expectedToolRegistered: testCase.expectedTool
          ? agent.ToolForge.registry.has(testCase.expectedTool)
          : null,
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
        candidates,
        descriptionOnlyTop10: descScores.slice(0, 10),
        enrichedJaccardTop10: enrichedScores.slice(0, 10),
        enrichedHybridTop10: enrichedHybridScores.slice(0, 10),
        descriptionOnlyExpectedRank: testCase.expectedTool
          ? descScores.findIndex(item => item.name === testCase.expectedTool) + 1
          : null,
        enrichedJaccardExpectedRank: testCase.expectedTool
          ? enrichedScores.findIndex(item => item.name === testCase.expectedTool) + 1
          : null,
        enrichedHybridExpectedRank: testCase.expectedTool
          ? enrichedHybridScores.findIndex(item => item.name === testCase.expectedTool) + 1
          : null
      };
    });
  }, cases);

  await page.close();
  return { build, observations, pageErrors };
}

function summarize(run) {
  const observations = run.observations.map(item => {
    const positive = Boolean(item.expectedTool);
    return {
      ...item,
      deterministicParserBypassed: item.deterministicIntent === null,
      semanticFallbackUsed: Boolean(item.action?.rationale?.toLowerCase().includes("semantic lsh")),
      selectedCorrectly: positive
        ? item.action?.tool === item.expectedTool
        : !item.action?.tool || item.action?.abstained,
      abstained: !item.action?.tool || Boolean(item.action?.abstained),
      expectedInTop8: positive && item.candidateNames.includes(item.expectedTool),
      descriptionOnlyTop1Correct: positive && item.descriptionOnlyTop10[0]?.name === item.expectedTool,
      enrichedJaccardTop1Correct: positive && item.enrichedJaccardTop10[0]?.name === item.expectedTool,
      enrichedHybridTop1Correct: positive && item.enrichedHybridTop10[0]?.name === item.expectedTool
    };
  });
  const positives = observations.filter(item => item.expectedTool);
  const negatives = observations.filter(item => !item.expectedTool);
  const count = items => items.filter(Boolean).length;
  return {
    build: run.build,
    total: observations.length,
    positiveCases: positives.length,
    negativeCases: negatives.length,
    registeredTargets: count(positives.map(item => item.expectedToolRegistered)),
    deterministicParserBypassed: count(observations.map(item => item.deterministicParserBypassed)),
    semanticFallbackUsed: count(observations.map(item => item.semanticFallbackUsed)),
    selectedCorrect: count(positives.map(item => item.selectedCorrectly)),
    selectedAccuracy: positives.length ? count(positives.map(item => item.selectedCorrectly)) / positives.length : 0,
    top8Recall: positives.length ? count(positives.map(item => item.expectedInTop8)) / positives.length : 0,
    descriptionOnlyFullScanTop1Accuracy: positives.length ? count(positives.map(item => item.descriptionOnlyTop1Correct)) / positives.length : 0,
    enrichedJaccardFullScanTop1Accuracy: positives.length ? count(positives.map(item => item.enrichedJaccardTop1Correct)) / positives.length : 0,
    enrichedHybridFullScanTop1Accuracy: positives.length ? count(positives.map(item => item.enrichedHybridTop1Correct)) / positives.length : 0,
    fullScanTop5Recall: positives.length
      ? positives.filter(item =>
          item.enrichedJaccardTop10.slice(0, 5).some(candidate => candidate.name === item.expectedTool)
        ).length / positives.length
      : 0,
    negativeFalseActionRate: negatives.length
      ? negatives.filter(item => !item.abstained).length / negatives.length
      : 0,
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
  const positiveCount = cases.filter(item => item.expectedTool).length;
  const gates = {
    allTargetsRegisteredInBothBuilds:
      baseline.registeredTargets === positiveCount && candidate.registeredTargets === positiveCount,
    allCandidatePromptsBypassDeterministicParser:
      candidate.deterministicParserBypassed === cases.length,
    candidateSemanticFallbackActuallyExercised:
      candidate.semanticFallbackUsed === cases.length,
    baselineFallbackObservedOnAtLeastAllButOnePrompt:
      baseline.semanticFallbackUsed >= cases.length - 1,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };
  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app diagnostic. Eight positive semantic-only requests plus two no-tool conversational controls. Records the existing LSH shortlist and compares exact full-registry SDR Jaccard rankings using description-only and enriched tool profiles, plus a hybrid similarity score. No tools are executed.",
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
