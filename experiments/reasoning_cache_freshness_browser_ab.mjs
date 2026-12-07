import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const samples = Math.max(7, Number(process.env.REASONING_CACHE_SAMPLES || 7));
const reportPath = process.env.REASONING_CACHE_REPORT ||
  "artifacts/reasoning-cache/cache-freshness-browser-ab.json";

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });

  const results = [];
  for (let sample = 0; sample < samples; sample++) {
    const result = await page.evaluate(async ({ sample }) => {
      const { ReasoningEngine } = await import("/src/engine/ReasoningEngine.js");
      const suffixes = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf"];
      const suffix = suffixes[sample % suffixes.length];
      const prompt = `repeatable cache probe ${suffix}`;
      const node = { label: `concept-${suffix}`, groundedFact: `initial fact ${suffix}` };
      const agent = { graph: { nodes: new Map([[node.label, node]]) } };
      const reasoning = Object.create(ReasoningEngine.prototype);
      reasoning.agent = agent;

      // Isolate ReasoningEngine.process()'s memoization contract. The deterministic
      // internal result reads live agent knowledge + the supplied options/context.
      // No assumptions are made about the quality of the broader language router.
      let internalRuns = 0;
      reasoning._processInternal = async (_txt, options = {}, context = null) => {
        internalRuns++;
        return {
          text: `knowledge=${node.groundedFact};option=${options.mode || "default"};context=${context?.tag || "default"}`,
          src: "CACHE_TEST"
        };
      };

      const call = async (options, context) => {
        const startedAt = performance.now();
        const value = await reasoning.process(prompt, options, context);
        return { value, elapsedMs: performance.now() - startedAt };
      };

      const stableOptions = { mode: "stable" };
      const stableContext = { tag: "stable" };
      const firstCall = await call(stableOptions, stableContext);

      // Change each input dimension independently while keeping prompt identical.
      node.groundedFact = `updated fact ${suffix}`;
      const knowledgeCall = await call(stableOptions, stableContext);
      const optionCall = await call({ mode: "changed" }, stableContext);
      const contextCall = await call(stableOptions, { tag: "changed" });

      return {
        prompt,
        firstText: String(firstCall.value?.text || ""),
        knowledgeText: String(knowledgeCall.value?.text || ""),
        optionText: String(optionCall.value?.text || ""),
        contextText: String(contextCall.value?.text || ""),
        knowledgeRefreshes: String(knowledgeCall.value?.text || "").includes(node.groundedFact),
        optionRefreshes: String(optionCall.value?.text || "").includes("option=changed"),
        contextRefreshes: String(contextCall.value?.text || "").includes("context=changed"),
        sameObjectKnowledge: firstCall.value === knowledgeCall.value,
        sameObjectOption: knowledgeCall.value === optionCall.value,
        sameObjectContext: optionCall.value === contextCall.value,
        internalRuns,
        secondCallLatencyMs: knowledgeCall.elapsedMs,
        optionCallLatencyMs: optionCall.elapsedMs,
        contextCallLatencyMs: contextCall.elapsedMs
      };
    }, { sample });

    results.push({ sample, ...result });
  }

  await page.close();
  return { build, results, pageErrors };
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function summarize(result) {
  const refreshLatencies = result.results.flatMap(x => [
    x.secondCallLatencyMs, x.optionCallLatencyMs, x.contextCallLatencyMs
  ]);
  return {
    samples: result.results.length,
    knowledgeRefreshes: result.results.filter(x => x.knowledgeRefreshes).length,
    optionRefreshes: result.results.filter(x => x.optionRefreshes).length,
    contextRefreshes: result.results.filter(x => x.contextRefreshes).length,
    staleSameObjectReturns: result.results.filter(x =>
      x.sameObjectKnowledge || x.sameObjectOption || x.sameObjectContext
    ).length,
    internalRunsPerSample: result.results.map(x => x.internalRuns),
    changedInputCallLatencyMs: {
      p50: percentile(refreshLatencies, 0.50),
      p95: percentile(refreshLatencies, 0.95),
      mean: refreshLatencies.reduce((sum, value) => sum + value, 0) / (refreshLatencies.length || 1)
    },
    pageErrors: result.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);
  const baselineSummary = summarize(baseline);
  const candidateSummary = summarize(candidate);

  const gates = {
    baselineReproducesStaleProcessResults:
      baselineSummary.knowledgeRefreshes === 0 &&
      baselineSummary.optionRefreshes === 0 &&
      baselineSummary.contextRefreshes === 0 &&
      baselineSummary.staleSameObjectReturns === samples &&
      baselineSummary.internalRunsPerSample.every(count => count === 1),
    candidateRefreshesAllChangedInputs:
      candidateSummary.knowledgeRefreshes === samples &&
      candidateSummary.optionRefreshes === samples &&
      candidateSummary.contextRefreshes === samples &&
      candidateSummary.staleSameObjectReturns === 0 &&
      candidateSummary.internalRunsPerSample.every(count => count === 4),
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium A/B of the real ReasoningEngine.process() method. A deterministic _processInternal stub reads live mutable agent knowledge, options and context. Seven isolated samples per build. The prompt remains identical across four calls while each non-prompt input changes independently. This isolates cache correctness; it is not a benchmark of language-generation quality or full-app response latency.",
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    raw: { baseline: baseline.results, candidate: candidate.results }
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[reasoning-cache-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
