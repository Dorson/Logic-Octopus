import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const samples = Math.max(7, Number(process.env.USER_QUEUE_SAMPLES || 7));
const reportPath = process.env.USER_QUEUE_REPORT ||
  "artifacts/user-queue/concurrent-turns-browser-ab.json";

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });

  const results = [];
  for (let sample = 0; sample < samples; sample++) {
    const result = await page.evaluate(async ({ sample }) => {
      const { AgentCore } = await import("/src/agent/AgentCore.js");
      const agent = Object.create(AgentCore.prototype);
      const suffix = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf"][sample];
      const prompts = [`first turn ${suffix}`, `second turn ${suffix}`, `third turn ${suffix}`];
      const processed = [];
      const dialogueRecords = [];
      const replies = [];
      let activeReasoningCalls = 0;
      let maxConcurrentReasoningCalls = 0;

      agent._isHandlingUser = false;
      agent.dialogue = {
        recordTurn: (role, text) => dialogueRecords.push({ role, text }),
        getComprehensiveGoal: text => text,
        classifySpeechAct: () => "DIRECTIVE",
        currentIntent: null
      };
      agent.compassion = null;
      agent.ingest = () => {};
      agent.reply = async text => { replies.push(text); };
      agent.executeActions = async () => [];
      agent.reasoning = {
        process: async text => {
          activeReasoningCalls++;
          maxConcurrentReasoningCalls = Math.max(maxConcurrentReasoningCalls, activeReasoningCalls);
          processed.push(text);
          await new Promise(resolve => setTimeout(resolve, 20));
          activeReasoningCalls--;
          return { text: `response:${text}` };
        }
      };

      const startedAt = performance.now();
      const firstPromise = agent.handleUser(prompts[0]);
      // Let the first turn enter its awaited reasoning call before sending two more.
      await new Promise(resolve => setTimeout(resolve, 0));
      const secondPromise = agent.handleUser(prompts[1]);
      const thirdPromise = agent.handleUser(prompts[2]);
      const turnResults = await Promise.all([firstPromise, secondPromise, thirdPromise]);
      const totalMs = performance.now() - startedAt;

      return {
        prompts,
        processed,
        dialogueRecords,
        replies,
        turnResults,
        processedInOrder: JSON.stringify(processed) === JSON.stringify(prompts),
        allTurnsResolved: turnResults.length === 3 && turnResults.every(value => typeof value === "string" && value.startsWith("response:")),
        maxConcurrentReasoningCalls,
        queueRemaining: Array.isArray(agent._pendingUserTurns) ? agent._pendingUserTurns.length : 0,
        isHandlingAfterDrain: Boolean(agent._isHandlingUser),
        totalMs
      };
    }, { sample });

    results.push({ sample, ...result });
  }

  await page.close();
  return { build, results, pageErrors };
}

function summarize(result) {
  const latencies = result.results.map(x => x.totalMs);
  return {
    samples: result.results.length,
    samplesWithOnlyFirstTurn: result.results.filter(x =>
      x.processed.length === 1 && x.processed[0] === x.prompts[0] && x.replies.length === 1
    ).length,
    samplesWithAllThreeTurns: result.results.filter(x => x.processed.length === 3).length,
    samplesWithCorrectOrder: result.results.filter(x => x.processedInOrder).length,
    samplesWithThreeReplies: result.results.filter(x => x.replies.length === 3).length,
    samplesWithThreeResolvedResults: result.results.filter(x => x.allTurnsResolved).length,
    maxConcurrentReasoningCalls: result.results.map(x => x.maxConcurrentReasoningCalls),
    remainingQueuedTurns: result.results.map(x => x.queueRemaining),
    handlerIdleAfterDrain: result.results.filter(x => !x.isHandlingAfterDrain).length,
    totalTurnLatencyMs: {
      p50: percentile(latencies, 0.50),
      p95: percentile(latencies, 0.95),
      mean: latencies.reduce((sum, value) => sum + value, 0) / (latencies.length || 1)
    },
    pageErrors: result.pageErrors
  };
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);
  const baselineSummary = summarize(baseline);
  const candidateSummary = summarize(candidate);

  const gates = {
    baselineReproducesLostTurns:
      baselineSummary.samplesWithOnlyFirstTurn === samples &&
      baselineSummary.samplesWithAllThreeTurns === 0,
    candidateProcessesEveryTurnInOrder:
      candidateSummary.samplesWithAllThreeTurns === samples &&
      candidateSummary.samplesWithCorrectOrder === samples &&
      candidateSummary.samplesWithThreeReplies === samples &&
      candidateSummary.samplesWithThreeResolvedResults === samples &&
      candidateSummary.handlerIdleAfterDrain === samples &&
      candidateSummary.remainingQueuedTurns.every(count => count === 0) &&
      candidateSummary.maxConcurrentReasoningCalls.every(count => count === 1),
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium A/B of AgentCore.handleUser() with an injected deterministic reasoning adapter. Three prompts are submitted while the first reasoning call is deliberately held open. The browser test records input order, reasoning calls, replies, resolved per-turn promises, maximum concurrency, queue drainage and page errors.",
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
  console.error("[user-turn-queue-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
