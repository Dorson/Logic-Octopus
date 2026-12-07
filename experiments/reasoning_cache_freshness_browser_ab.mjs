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
      const [{ ReasoningEngine }, { SDR }, { Sys }] = await Promise.all([
        import("/src/engine/ReasoningEngine.js"),
        import("/src/structs.js"),
        import("/src/utils.js")
      ]);

      const suffixes = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf"];
      const suffix = suffixes[sample % suffixes.length];
      const concept = `qzvplorimetry${suffix}`;
      const initialGrounding = `first taxonomy ${suffix}`;
      const updatedGrounding = `updated taxonomy ${suffix}`;
      const nodeId = Sys.hash(concept);
      const nodeSdr = SDR.simHash(concept);
      const node = {
        id: nodeId,
        lbl: concept,
        oIds: [Sys.hash(initialGrounding)],
        oNames: [initialGrounding],
        oRels: ["is_a"],
        sdr: nodeSdr
      };
      const graph = {
        nodes: new Map([[nodeId, node]]),
        // The real GraphManager.add() returns a node when semantic lookup misses.
        // This fixture contains one target concept, so route any such lookup to
        // that node and keep its live relation arrays observable across turns.
        add() {
          return node;
        }
      };
      const agent = { graph, fitness: 0.5 };
      const reasoning = Object.create(ReasoningEngine.prototype);
      reasoning.agent = agent;

      const originalProcessInternal = reasoning._processInternal;
      let internalRuns = 0;
      reasoning._processInternal = function (...args) {
        internalRuns++;
        return originalProcessInternal.apply(this, args);
      };

      try {
        const query = `what is ${concept}?`;
        const firstStart = performance.now();
        const first = await reasoning.process(query, {}, null);
        const firstMs = performance.now() - firstStart;

        // Simulate new, independently grounded knowledge arriving between turns:
        // same question, same engine, but the live concept node now has a new taxonomy.
        node.oIds[0] = Sys.hash(updatedGrounding);
        node.oNames[0] = updatedGrounding;
        node.oRels[0] = "is_a";

        const secondStart = performance.now();
        const second = await reasoning.process(query, {}, { depth: 0, queries: [] });
        const secondMs = performance.now() - secondStart;

        const firstText = String(first?.text || "");
        const secondText = String(second?.text || "");
        return {
          concept,
          firstHasInitialGrounding: firstText.toLowerCase().includes(initialGrounding),
          secondHasUpdatedGrounding: secondText.toLowerCase().includes(updatedGrounding),
          secondStillHasOldGrounding: secondText.toLowerCase().includes(initialGrounding),
          sameResultObject: first === second,
          internalRuns,
          firstMs,
          secondMs,
          firstText,
          secondText
        };
      } finally {
        SDR.release(nodeSdr);
      }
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
  const secondLatencies = result.results.map(x => x.secondMs);
  return {
    samples: result.results.length,
    firstTurnGroundedCorrectly: result.results.filter(x => x.firstHasInitialGrounding).length,
    secondTurnRefreshedFromLiveKnowledge: result.results.filter(x => x.secondHasUpdatedGrounding).length,
    secondTurnStaleOldGrounding: result.results.filter(x =>
      x.secondStillHasOldGrounding && !x.secondHasUpdatedGrounding
    ).length,
    secondTurnSameObjectReturned: result.results.filter(x => x.sameResultObject).length,
    internalRunsPerSample: result.results.map(x => x.internalRuns),
    secondCallLatencyMs: {
      p50: percentile(secondLatencies, 0.50),
      p95: percentile(secondLatencies, 0.95),
      mean: secondLatencies.reduce((sum, value) => sum + value, 0) / (secondLatencies.length || 1)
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
    baselineReproducesStaleKnowledge:
      baselineSummary.firstTurnGroundedCorrectly === samples &&
      baselineSummary.secondTurnStaleOldGrounding === samples &&
      baselineSummary.secondTurnRefreshedFromLiveKnowledge === 0 &&
      baselineSummary.secondTurnSameObjectReturned === samples &&
      baselineSummary.internalRunsPerSample.every(count => count === 1),
    candidateRefreshesSamePromptAfterKnowledgeUpdate:
      candidateSummary.firstTurnGroundedCorrectly === samples &&
      candidateSummary.secondTurnRefreshedFromLiveKnowledge === samples &&
      candidateSummary.secondTurnStaleOldGrounding === 0 &&
      candidateSummary.secondTurnSameObjectReturned === 0 &&
      candidateSummary.internalRunsPerSample.every(count => count === 2),
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium A/B through ReasoningEngine.process -> _processInternal -> handleConversation -> _semanticExplanation -> NaturalLanguageSynthesizer.synthesizeExplanation. Seven isolated samples per build. The same concept node receives an updated grounded taxonomy between identical prompts.",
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
