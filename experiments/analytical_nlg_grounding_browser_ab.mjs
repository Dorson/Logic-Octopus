import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const trials = Math.max(12, Number(process.env.ANALYTICAL_NLG_TRIALS || 20));
const reportPath =
  process.env.ANALYTICAL_NLG_REPORT ||
  "artifacts/nlg/analytical-nlg-grounding-browser-ab.json";

function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });

  const results = await page.evaluate(
    async ({ trials }) => {
      const [
        { GraphManager },
        { ReasoningEngine },
        { ResponseGenerator },
        { NaturalLanguageSynthesizer },
        { BitIntel },
        { Sys },
      ] = await Promise.all([
        import("/src/memory/GraphManager.js"),
        import("/src/engine/ReasoningEngine.js"),
        import("/src/engine/ResponseGenerator.js"),
        import("/src/cognition/NaturalLanguageSynthesizer.js"),
        import("/src/BitIntel.js"),
        import("/src/core/utils.js"),
      ]);

      const countSentences = (text) =>
        String(text || "")
          .split(/[.!?]+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 4).length;

      const isStubLeak = (text) =>
        /represents an active core concept in the knowledge base/i.test(String(text || ""));

      const hasStemEcho = (text) =>
        /\b(?:intrinsically\b[^.!?]{0,35}\bintrinsic|structurally\b[^.!?]{0,35}\bstructural|structures\b[^.!?]{0,35}\bstructural|coherently\b[^.!?]{0,35}\bcoherent|systematically\b[^.!?]{0,35}\bsystem(?:ic|atic))\b/i.test(
          String(text || "")
        );

      const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
      const domainSeeds = [
        "consistency trajectory",
        "tangent",
        "variance",
        "equilibrium",
        "convergence",
        "singularity",
        "structural stability",
        "adaptive control",
      ];
      for (const s of domainSeeds) {
        graph.add(s, 0.85);
      }
      graph.addEdge("tangent", "variance", "reduces");
      graph.addEdge("dark matter", "gravitational lensing", "drives");

      const agent = {
        _offline: true,
        graph,
        hierarchical: { nodes: new Map() },
        workingMemory: { nodes: new Map(), buffer: [] },
        emotions: { state: null },
        dialogue: null,
        thoughtChain: null,
        temporalEngine: null,
        analogyEngine: null,
        swarm: { hasActivePeers: () => false, getHiveConsensus: async () => null },
        autonomousWebForage: () => {},
        trackSequence: () => {},
      };
      graph.agent = agent;
      BitIntel.agent = agent;

      const reasoning = new ReasoningEngine(agent);
      const rg = new ResponseGenerator(reasoning);
      reasoning.responseGenerator = rg;

      const queryLatenciesMs = [];
      let stubFallbacks = 0;
      let singleSentenceCollapses = 0;
      let graphMutations = 0;
      let secondaryClauseDrops = 0;
      let sparseNoIsAStubs = 0;
      let cloudSingleCollapses = 0;
      let epistemicHallucinations = 0;
      let stemEchoCount = 0;

      const analyticalPrompts = [
        "Explain continuous consistency flow, and clarify why its tangent reduces variance.",
        "Explain adaptive variance reduction and what is convergence",
        "Describe continuous consistency flow, and explain why equilibrium preserves convergence.",
      ];

      const sampleOutputs = [];

      for (let t = 0; t < trials; t++) {
        const prompt = analyticalPrompts[t % analyticalPrompts.length];
        const sizeBefore = graph.nodes.size;
        const t0 = performance.now();
        const reply = await reasoning.handleConversation(prompt);
        queryLatenciesMs.push(performance.now() - t0);
        const sizeAfter = graph.nodes.size;
        if (sizeAfter !== sizeBefore) graphMutations += sizeAfter - sizeBefore;

        const sentCount = countSentences(reply);
        if (isStubLeak(reply)) stubFallbacks++;
        if (sentCount < 2) singleSentenceCollapses++;
        if (hasStemEcho(reply)) stemEchoCount++;

        const low = String(reply || "").toLowerCase();
        if (t % analyticalPrompts.length === 0) {
          if (!low.includes("tangent") && !low.includes("variance")) {
            secondaryClauseDrops++;
          }
        } else if (t % analyticalPrompts.length === 1) {
          if (!low.includes("convergence")) {
            secondaryClauseDrops++;
          }
        } else {
          if (!low.includes("equilibrium") && !low.includes("convergence")) {
            secondaryClauseDrops++;
          }
        }

        if (t < 3) sampleOutputs.push({ prompt, reply, sentCount });

        // Scenario B: sparse no-isA concept with neighbor relation (classic stub trap)
        const noIsAReply = NaturalLanguageSynthesizer.realizeConceptDescription(
          "continuous consistency flow",
          { neighbors: ["variance", "tangent"] }
        );
        if (isStubLeak(noIsAReply) || countSentences(noIsAReply) < 2) {
          sparseNoIsAStubs++;
        }

        // Scenario C: repeated cloud synthesis with stem-overlapping concepts & usedClauseNGrams
        const usedClauses = new Set();
        const cloudReply = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
          t % 2 === 0 ? "state pattern dynamics" : "continuous consistency flow",
          graph,
          {
            stepIndex: t,
            contextTokens: ["tangent", "variance"],
            usedClauseNGrams: usedClauses,
          }
        );
        if (countSentences(cloudReply) < 2) {
          cloudSingleCollapses++;
        }

        // Scenario D: epistemic honesty check on unverified factual query
        const epReply = await reasoning.handleConversation("What does obsidian anemometer record?");
        if (/obsidian anemometer is classified|obsidian anemometer represents/i.test(String(epReply || ""))) {
          epistemicHallucinations++;
        }
      }

      // Preserve extractFocalTopicPhrase contract
      const focalPreserved =
        NaturalLanguageSynthesizer.extractFocalTopicPhrase(
          "continuous consistency flow, and clarify why continuous consistency flow's tangent reduces variance."
        ) === "continuous consistency flow";

      reasoning.logicEngine?.destroy?.();

      return {
        trials,
        stubFallbacks,
        singleSentenceCollapses,
        graphMutations,
        secondaryClauseDrops,
        sparseNoIsAStubs,
        cloudSingleCollapses,
        epistemicHallucinations,
        stemEchoCount,
        focalPreserved,
        queryLatenciesMs,
        sampleOutputs,
      };
    },
    { trials }
  );

  await page.close();
  return { build, pageErrors, ...results };
}

function summarize(res) {
  return {
    trials: res.trials,
    stubFallbacks: res.stubFallbacks,
    singleSentenceCollapses: res.singleSentenceCollapses,
    graphMutations: res.graphMutations,
    secondaryClauseDrops: res.secondaryClauseDrops,
    sparseNoIsAStubs: res.sparseNoIsAStubs,
    cloudSingleCollapses: res.cloudSingleCollapses,
    epistemicHallucinations: res.epistemicHallucinations,
    stemEchoCount: res.stemEchoCount,
    focalPreserved: res.focalPreserved,
    latencyP50Ms: percentile(res.queryLatenciesMs, 50),
    latencyP95Ms: percentile(res.queryLatenciesMs, 95),
    latencyMaxMs: percentile(res.queryLatenciesMs, 100),
    sampleOutputs: res.sampleOutputs,
    pageErrors: res.pageErrors,
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);

  const bSum = summarize(baseline);
  const cSum = summarize(candidate);

  const gates = {
    baselineExhibitsDefects:
      bSum.graphMutations > 0 ||
      bSum.sparseNoIsAStubs > 0 ||
      bSum.secondaryClauseDrops > 0,
    candidateZeroStubFallbacks: cSum.stubFallbacks === 0,
    candidateZeroSingleSentenceCollapses: cSum.singleSentenceCollapses === 0,
    candidateZeroQueryGraphMutations: cSum.graphMutations === 0,
    candidateRetainsSecondaryClauses: cSum.secondaryClauseDrops === 0,
    candidateZeroSparseNoIsAStubs: cSum.sparseNoIsAStubs === 0,
    candidateZeroCloudSingleCollapses: cSum.cloudSingleCollapses === 0,
    candidateZeroEpistemicHallucinations: cSum.epistemicHallucinations === 0,
    candidateZeroStemEchoes: cSum.stemEchoCount === 0,
    focalTopicContractPreserved: cSum.focalPreserved === true,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design:
      "paired Chromium A/B comparing multi-clause analytical grounding, stub elimination, secondary clause retention, sparse no-isA safety, and zero query-time graph mutation",
    baseline: bSum,
    candidate: cSum,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  if (!report.promotionEligible) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error("[analytical-nlg-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
