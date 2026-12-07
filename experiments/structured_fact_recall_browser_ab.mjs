import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const reportPath = process.env.FACT_MEMORY_REPORT ||
  "artifacts/fact-memory/structured-fact-recall-browser-ab.json";

const fact = "The zephyrite gauge measures pressure in kilopascals.";
const distractor = "The fjord lantern emits amber light.";
const question = "What does zephyrite gauge measure?";

async function probeBuild(browser, build, url) {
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

  const result = await page.evaluate(async ({ fact, distractor, question }) => {
    const agent = window.Octopus;
    if (!agent) throw new Error("The application did not expose window.Octopus.");
    window.isPaused = true;

    const before = {
      qaCalls: agent.qaEngine?.totalQueriesExecuted ?? null,
      boundTensors: agent.tensorPathEngine?.boundTensorHistory?.length ?? null
    };
    const acceptedSpeechAct = agent.dialogue.classifySpeechAct(fact);
    const ingestedTexts = [];
    const originalIngest = agent.ingest.bind(agent);
    agent.ingest = (...args) => {
      ingestedTexts.push(String(args[0] || ""));
      return originalIngest(...args);
    };

    // Isolate declarative ingestion from the unrelated natural-language
    // response path. handleUser() and the production ingest() path remain real.
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "Acknowledged." });
    await agent.handleUser(fact);
    await agent.handleUser(distractor);
    agent.reasoning.process = originalProcess;

    const deadline = Date.now() + 30000;
    let queueDepth = null;
    while (Date.now() < deadline) {
      queueDepth = window.BitIntel?.batcher?.queueDepth;
      const labels = Array.from(agent.workingMemory.nodes.values()).map(node => String(node.lbl).toLowerCase());
      if (labels.includes("zephyrite") && (queueDepth === 0 || queueDepth === undefined)) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }

    const memoryNodes = Array.from(agent.workingMemory.nodes.values());
    const byLabel = new Map(memoryNodes.map(node => [String(node.lbl).toLowerCase(), node]));
    const targetLabels = ["zephyrite", "gauge", "measures", "pressure", "kilopascals"];
    const tokenPresence = Object.fromEntries(targetLabels.map(label => [label, byLabel.has(label)]));
    const factNodes = targetLabels.map(label => byLabel.get(label)).filter(Boolean);
    const typedRelationFields = factNodes.filter(node =>
      Array.isArray(node.oRels) && node.oRels.length > 0
    ).length;
    const genericNeighborLinks = factNodes.reduce((sum, node) => sum + (node.oIds?.length || 0), 0);

    const afterIngestion = {
      ingestedTexts: [...ingestedTexts],
      queueDepth,
      tokenPresence,
      factNodesFound: factNodes.length,
      typedRelationFields: typedRelationFields,
      genericNeighborLinks,
      qaCalls: agent.qaEngine?.totalQueriesExecuted ?? null,
      boundTensors: agent.tensorPathEngine?.boundTensorHistory?.length ?? null
    };

    // Query the live application through the same AgentCore entry point used
    // by the chat UI. No QA method is called by the test during this query.
    const queryStarted = performance.now();
    let normalReply = "";
    let normalQueryError = null;
    try {
      normalReply = await Promise.race([
        agent.handleUser(question),
        new Promise((_, reject) => setTimeout(() => reject(new Error("normal chat query timed out after 45s")), 45000))
      ]);
    } catch (error) {
      normalQueryError = error.message;
    }
    const normalQueryMs = performance.now() - queryStarted;
    const afterNormalQuery = {
      qaCalls: agent.qaEngine?.totalQueriesExecuted ?? null,
      boundTensors: agent.tensorPathEngine?.boundTensorHistory?.length ?? null
    };

    // Positive control: the pre-existing QA primitive can answer the same
    // fact when the source sentence is handed to it directly. This does NOT
    // count as memory retrieval; it demonstrates that the dormant primitive
    // is capable of a narrow, exact subject/verb/object lookup.
    let directQa = null;
    try {
      directQa = agent.qaEngine.answerQuestion(
        question,
        fact,
        ["pressure", "kilopascals", "temperature", "voltage"]
      );
    } catch (error) {
      directQa = { error: error.message };
    }

    return {
      acceptedSpeechAct,
      before,
      afterIngestion,
      normalReply: String(normalReply || ""),
      normalQueryError,
      normalQueryMs,
      afterNormalQuery,
      normalQueryInvokedQa:
        before.qaCalls !== null && afterNormalQuery.qaCalls !== before.qaCalls,
      normalQueryBoundFactTensor:
        before.boundTensors !== null && afterNormalQuery.boundTensors > before.boundTensors,
      directQa
    };
  }, { fact, distractor, question });

  await page.close();
  return { build, result, pageErrors };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);

  const summarize = run => ({
    acceptedSpeechAct: run.result.acceptedSpeechAct,
    ingestedUserAssertions: run.result.afterIngestion.ingestedTexts.length,
    tokenPresence: run.result.afterIngestion.tokenPresence,
    factNodesFound: run.result.afterIngestion.factNodesFound,
    typedRelationFields: run.result.afterIngestion.typedRelationFields,
    genericNeighborLinks: run.result.afterIngestion.genericNeighborLinks,
    boundTensorDeltaAfterIngestion:
      run.result.afterIngestion.boundTensors - run.result.before.boundTensors,
    qaCallDeltaThroughNormalChat:
      run.result.afterNormalQuery.qaCalls - run.result.before.qaCalls,
    normalQueryInvokedQa: run.result.normalQueryInvokedQa,
    normalQueryBoundFactTensor: run.result.normalQueryBoundFactTensor,
    normalReply: run.result.normalReply,
    normalQueryError: run.result.normalQueryError,
    normalQueryMs: Number(run.result.normalQueryMs.toFixed(1)),
    directQaAnswer: run.result.directQa?.bestMatchConcept || null,
    directQaSimilarity: run.result.directQa?.similarity ?? null,
    pageErrors: run.pageErrors
  });

  const baselineSummary = summarize(baseline);
  const candidateSummary = summarize(candidate);
  const disconnected = summary =>
    summary.acceptedSpeechAct === "ASSERTION" &&
    summary.ingestedUserAssertions >= 2 &&
    Object.values(summary.tokenPresence).every(Boolean) &&
    summary.typedRelationFields === 0 &&
    summary.boundTensorDeltaAfterIngestion === 0 &&
    summary.qaCallDeltaThroughNormalChat === 0 &&
    summary.normalQueryInvokedQa === false &&
    summary.normalQueryBoundFactTensor === false;

  const gates = {
    baselineReproducesTokenOnlyFactIngestion: disconnected(baselineSummary),
    candidateConfirmsStructuredQAIsNotConnectedToChat: disconnected(candidateSummary),
    directQaPrimitivePassesPositiveControl:
      baselineSummary.directQaAnswer === "pressure" &&
      candidateSummary.directQaAnswer === "pressure",
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Diagnostic paired Chromium A/B using the full Vite application and booted AgentCore on both builds. A novel declarative fact and a distractor are submitted through AgentCore.handleUser() with only the response-generation method stubbed for those two turns; production dialogue classification and KnowledgeManager ingestion remain real. The test then asks the fact question through the real AgentCore.handleUser()/ReasoningEngine.process() route and records whether the compositional QA engine or semantic tensor encoder is called. A positive control passes the original source sentence directly to the existing QA primitive; that checks the primitive, not retrieval from memory. One isolated app session per build. This diagnoses the integration boundary and is not a broad language-quality benchmark.",
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    diagnosticReproduced: Object.values(gates).every(Boolean),
    raw: { baseline: baseline.result, candidate: candidate.result }
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    diagnosticReproduced: report.diagnosticReproduced,
    report: reportPath
  }, null, 2));

  if (!report.diagnosticReproduced) process.exitCode = 1;
} catch (error) {
  console.error("[fact-memory-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
