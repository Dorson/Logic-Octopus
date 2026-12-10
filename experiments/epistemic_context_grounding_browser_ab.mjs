import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const samples = Math.max(7, Number(process.env.EPISTEMIC_AB_SAMPLES || 7));
const reportPath = process.env.EPISTEMIC_AB_REPORT || "artifacts/epistemic-grounding/browser-ab.json";

const scenarios = [
  { id: "prompt_only", mode: "none", expectedBaselineResolved: false, expectedCandidateResolved: false },
  { id: "vfs_grounded", mode: "vfs", expectedBaselineResolved: true, expectedCandidateResolved: true },
  { id: "graph_grounded", mode: "graph", expectedBaselineResolved: true, expectedCandidateResolved: true },
];

async function probeMultiTurn(browser, build, url) {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  const results = [];
  for (let sample = 0; sample < samples; sample++) {
    const term = `xqzvplorimetrymultiturn${sample}`;
    const result = await page.evaluate(async ({ term }) => {
      const [{ FocusedThoughtChainEngine }, { VFS }, { SDR }, { Sys }] = await Promise.all([
        import("/src/engine/FocusedThoughtChainEngine.js"),
        import("/src/vfs.js"),
        import("/src/core/structs.js"),
        import("/src/core/utils.js"),
      ]);
      const originalRead = VFS.read;
      const originalWrite = VFS.write;
      const graph = {
        nodes: new Map(),
        add(label) {
          const node = { lbl: label, flags: 0, fam: 230, blf: 0.9, sdr: {} };
          this.nodes.set(Sys.hash(label.toLowerCase()), node);
          return node;
        },
      };
      const engine = Object.create(FocusedThoughtChainEngine.prototype);
      Object.assign(engine, {
        agent: { _offline: true, _metabolicPaused: false, graph },
        learningDesires: [],
        totalChainsFormulated: 0,
        totalRevisionsExecuted: 0,
        totalMindChanges: 0,
        totalBranchesEvaluated: 0,
        lastConclusion: null,
        lastOutputParams: null,
        chainHistory: [],
        maxHistory: 20,
        shortTermMemory: [],
        maxShortTerm: 16,
        isPonderingChain: false,
      });
      // Keep the real epistemic boundary evaluation, foraging, and stratified ordering.
      // Stub only later synthesis/learning phases so this test isolates grounding carry-over.
      engine.exploreThoughtBranches = async () => ({
        decision: "ACCEPTED", method: "EPISTEMIC_GAP", winningBranch: { score: 0.5 },
      });
      engine.buildSemanticChainCloud = () => ({
        cloudCoherence: 0.5, cloudSDR: SDR.acquire(),
      });
      engine.executeMultiPassRevisions = steps => ({
        revisedSteps: steps, mindChangedCount: 0, dialecticTriads: [], revisionHistory: [],
      });
      engine.synthesizeConclusionAndProvokeNext = () => ({
        conclusionText: "No independent definition was established.",
        nextThoughtSeed: "Seek independent evidence",
        conclusionSDR: null,
      });
      engine.applyByproductLearning = async () => ({});
      VFS.read = async () => null;
      VFS.write = async () => true;
      try {
        const first = await engine.formulateThoughtChain(term, { maxPasses: 1 });
        const firstNode = Array.from(graph.nodes.values()).find(n => n.lbl?.toLowerCase() === term);
        const second = await engine.formulateThoughtChain(term, { maxPasses: 1 });
        const secondStep = second.steps.find(s => s.concept?.toLowerCase() === term);
        return {
          firstBoundaryUnknown: first.boundaries.unknownCount,
          firstNodeCreated: Boolean(firstNode),
          firstNodeProtected: Boolean(firstNode && (firstNode.flags & 32) !== 0),
          secondStage: secondStep?.stage ?? null,
          secondTag: secondStep?.tag ?? null,
          learningDesireRetained: engine.learningDesires.includes(`Learn unknown concept: ${term}`),
          pageErrors: [],
        };
      } finally {
        VFS.read = originalRead;
        VFS.write = originalWrite;
      }
    }, { term });
    results.push({ sample, ...result });
  }
  await page.close();
  return { results, pageErrors };
}

async function probeBuild(browser, build, url) {
  const results = [];
  const pageErrors = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });

  for (let sample = 0; sample < samples; sample++) {
    for (const scenario of scenarios) {
      const term = `xqzvplorimetry${sample}${build === "baseline" ? "b" : "c"}`;
      const result = await page.evaluate(async ({ term, mode }) => {
        const [{ FocusedThoughtChainEngine }, { VFS }] = await Promise.all([
          import("/src/engine/FocusedThoughtChainEngine.js"),
          import("/src/vfs.js"),
        ]);
        const originalRead = VFS.read;
        const originalWrite = VFS.write;
        const existing = [];
        const graph = {
          nodes: new Map(),
          add(label) {
            const node = { lbl: label, flags: 0 };
            this.nodes.set(label, node);
            return node;
          },
        };
        if (mode === "graph") {
          const prior = { lbl: `prior association for ${term}`, flags: 0 };
          graph.nodes.set("prior", prior);
        }
        const engine = Object.create(FocusedThoughtChainEngine.prototype);
        engine.agent = { _offline: true, _metabolicPaused: false, graph };
        engine.learningDesires = [];
        VFS.read = async (path) => mode === "vfs" && path === "/memory/scratchpad.txt"
          ? `Independent fixture definition: ${term} is a grounded test concept.`
          : null;
        VFS.write = async () => true;
        const started = performance.now();
        try {
          const [outcome] = await engine.forageUnknowns(
            [{ word: term }],
            `What does ${term} mean?`,
          );
          const gapResult = await engine.executeCognitiveMethod(
            "EPISTEMIC_GAP",
            `What does ${term} mean?`,
            { concept: term, stage: "INFERRED", entailment: 0.3 },
          );
          return {
            gapMetaResolved: gapResult.meta?.resolved,
            resolved: outcome.resolved,
            source: outcome.source,
            definition: outcome.definition,
            graphNodeCreated: graph.nodes.has(term),
            graphNodeFlags: graph.nodes.get(term)?.flags ?? null,
            learningDesireRecorded: engine.learningDesires.includes(`Learn unknown concept: ${term}`),
            latencyMs: performance.now() - started,
          };
        } finally {
          VFS.read = originalRead;
          VFS.write = originalWrite;
        }
      }, { term, mode: scenario.mode });
      results.push({ sample, scenario: scenario.id, ...result });
    }
  }

  await context.close();
  return { build, results, pageErrors };
}

function summarizeMultiTurn(result) {
  return {
    samples: result.results.length,
    firstTurnProtectedNodes: result.results.filter(x => x.firstNodeProtected).length,
    secondTurnAxiomPromotions: result.results.filter(x => x.secondStage === "AXIOM").length,
    secondTurnNonAxiom: result.results.filter(x => x.secondStage && x.secondStage !== "AXIOM").length,
    learningDesireRetained: result.results.filter(x => x.learningDesireRetained).length,
    pageErrors: result.pageErrors,
  };
}

function summarize(buildResult, build) {
  const promptOnly = buildResult.results.filter(x => x.scenario === "prompt_only");
  const vfs = buildResult.results.filter(x => x.scenario === "vfs_grounded");
  const graph = buildResult.results.filter(x => x.scenario === "graph_grounded");
  return {
    samples: promptOnly.length,
    promptOnlyResolved: promptOnly.filter(x => x.resolved).length,
    promptOnlyProtectedNodes: promptOnly.filter(x => x.graphNodeCreated && (x.graphNodeFlags & 32) !== 0).length,
    promptOnlyLearningDesires: promptOnly.filter(x => x.learningDesireRecorded).length,
    promptOnlyGapMetaResolved: promptOnly.filter(x => x.gapMetaResolved === true).length,
    vfsGroundingPreserved: vfs.filter(x => x.resolved && x.source === "vfs:/memory/scratchpad.txt" && x.graphNodeCreated && (x.graphNodeFlags & 32) !== 0).length,
    graphGroundingPreserved: graph.filter(x => x.resolved && x.source === "graph_neighbors" && x.graphNodeCreated && (x.graphNodeFlags & 32) !== 0).length,
    medianPromptOnlyLatencyMs: median(promptOnly.map(x => x.latencyMs)),
    pageErrors: buildResult.pageErrors,
    expectedPromptOnlyResolved: 0,
  };
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a-b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

await import("node:fs/promises").then(fs => fs.mkdir("artifacts/epistemic-grounding", { recursive: true }));
const browser = await chromium.launch({ headless: true });
try {
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);
  const baselineMultiTurn = await probeMultiTurn(browser, "baseline", baselineUrl);
  const candidateMultiTurn = await probeMultiTurn(browser, "candidate", candidateUrl);
  const baselineMultiTurnSummary = summarizeMultiTurn(baselineMultiTurn);
  const candidateMultiTurnSummary = summarizeMultiTurn(candidateMultiTurn);
  const baselineSummary = summarize(baseline, "baseline");
  const candidateSummary = summarize(candidate, "candidate");
  const report = {
    generatedAt: new Date().toISOString(),
    design: "paired direct-runtime method A/B; fresh engine and graph per probe; no LLM output variability",
    scenarios,
    baseline: baselineSummary,
    candidate: candidateSummary,
    multiTurn: { baseline: baselineMultiTurnSummary, candidate: candidateMultiTurnSummary },
    gates: {
      baselineRejectsPromptOnlyGrounding: baselineSummary.promptOnlyResolved === 0 && baselineSummary.promptOnlyProtectedNodes === 0 && baselineSummary.promptOnlyLearningDesires === samples,
      candidateRejectsPromptOnlyGrounding: candidateSummary.promptOnlyResolved === 0 && candidateSummary.promptOnlyProtectedNodes === 0 && candidateSummary.promptOnlyLearningDesires === samples,
      baselineReportsUnresolvedGapAccurately: baselineSummary.promptOnlyGapMetaResolved === 0,
      candidateReportsUnresolvedGapAccurately: candidateSummary.promptOnlyGapMetaResolved === 0,
      baselineMultiTurnAvoidsKnowledgeContamination: baselineMultiTurnSummary.firstTurnProtectedNodes === 0 && baselineMultiTurnSummary.secondTurnAxiomPromotions === 0 && baselineMultiTurnSummary.secondTurnNonAxiom === samples && baselineMultiTurnSummary.learningDesireRetained === samples,
      candidateMultiTurnPreventsKnowledgeContamination: candidateMultiTurnSummary.firstTurnProtectedNodes === 0 && candidateMultiTurnSummary.secondTurnAxiomPromotions === 0 && candidateMultiTurnSummary.secondTurnNonAxiom === samples && candidateMultiTurnSummary.learningDesireRetained === samples,
      noMultiTurnBrowserErrors: baselineMultiTurn.pageErrors.length === 0 && candidateMultiTurn.pageErrors.length === 0,
      independentVfsGroundingPreserved: candidateSummary.vfsGroundingPreserved === samples,
      independentGraphGroundingPreserved: candidateSummary.graphGroundingPreserved === samples,
      noBrowserPageErrors: baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0,
    },
    raw: { baseline: baseline.results, candidate: candidate.results },
  };
  report.promotionEligible = Object.values(report.gates).every(Boolean);
  await (await import("node:fs/promises")).writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ baseline: baselineSummary, candidate: candidateSummary, multiTurn: report.multiTurn, gates: report.gates, promotionEligible: report.promotionEligible, reportPath }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
} finally {
  await browser.close();
}
