import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4181";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.NEGATED_FACT_REPORT ||
  "artifacts/fact-state/negated-assertion-browser-ab.json";

const positive = "The zephyrite sensor measures pressure in kilopascals.";
const negative = "The zephyrite sensor does not measure pressure in kilopascals.";
const question = "What does zephyrite sensor measure?";
const locatorQuestion = "Where does zephyrite sensor measure pressure?";

const normalize = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();

async function waitForAgent(page) {
  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted),
    null,
    { timeout: 180000 }
  );
}

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(180000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const stateBeforeReload = await page.evaluate(async ({ positive, negative, question, locatorQuestion }) => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const classifier = agent.grammarClassifier || agent.qaEngine?.classifier;
    const speechAct = agent.dialogue.classifySpeechAct(negative);
    const parsedNegative = classifier?.classifySentence?.(negative) || null;

    let structuredIngestCallsForNegative = 0;
    const originalStructuredIngest = agent.knowledge.ingestStructuredAssertion.bind(agent.knowledge);
    agent.knowledge.ingestStructuredAssertion = (...args) => {
      structuredIngestCallsForNegative++;
      return originalStructuredIngest(...args);
    };

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "ACKNOWLEDGED" });
    try {
      await agent.handleUser(positive);
      await agent.handleUser(negative);
    } finally {
      agent.reasoning.process = originalProcess;
      agent.knowledge.ingestStructuredAssertion = originalStructuredIngest;
    }

    const graph = agent.graph;
    const subjectNode = Array.from(graph.nodes.values()).find(
      node => norm(node.lbl) === "zephyrite sensor"
    );
    const edges = [];
    if (subjectNode) {
      for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
        const target = graph.nodes.get(subjectNode.oIds[index]);
        edges.push({
          relation: norm(subjectNode.oRels?.[index]),
          target: norm(target?.lbl || subjectNode.oNames?.[index])
        });
      }
    }

    const directAnswer = agent.knowledge.answerQuestionFromMemory(question)?.text || null;
    const directLocatorAnswer = agent.knowledge.answerQuestionFromMemory(locatorQuestion)?.text || null;

    const requiredIds = new Set();
    if (subjectNode) {
      requiredIds.add(subjectNode.id);
      for (const id of subjectNode.oIds || []) requiredIds.add(id);
    }
    const dirtySet = graph.persistenceDirtySet || graph.dirtySet;
    const deferredDirtyIds = dirtySet
      ? Array.from(dirtySet).filter(id => !requiredIds.has(id))
      : [];
    if (dirtySet && requiredIds.size) {
      dirtySet.clear();
      for (const id of requiredIds) dirtySet.add(id);
      await agent.persistence.saveDirty();
      for (const id of deferredDirtyIds) dirtySet.add(id);
    }
    const unsavedRequiredIds = dirtySet
      ? Array.from(requiredIds).filter(id => dirtySet.has(id))
      : [];

    return {
      speechAct,
      parsedNegative: parsedNegative ? {
        subject: parsedNegative.subject,
        verb: parsedNegative.verb,
        object: parsedNegative.object,
        locator: parsedNegative.locator,
        tokens: parsedNegative.tokens?.map(token => ({ word: token.word, role: token.role }))
      } : null,
      structuredIngestCallsForNegative,
      edges,
      directAnswer,
      directLocatorAnswer,
      allRelevantNodesFlushed: requiredIds.size > 0 && unsavedRequiredIds.length === 0,
      unsavedRequiredIds
    };
  }, { positive, negative, question, locatorQuestion });

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const afterReload = await page.evaluate(async ({ question, locatorQuestion }) => {
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    let reasoningCalls = 0;
    agent.reasoning.process = async () => {
      reasoningCalls++;
      return { text: "GENERAL_FALLBACK" };
    };

    let reply = "";
    let locatorReply = "";
    try {
      reply = String(await agent.handleUser(question) || "");
      locatorReply = String(await agent.handleUser(locatorQuestion) || "");
    } finally {
      agent.reasoning.process = originalProcess;
    }
    return { reply, locatorReply, reasoningCalls };
  }, { question, locatorQuestion });

  await page.close();
  return { build, stateBeforeReload, afterReload, pageErrors };
}

function summarize(run) {
  return {
    speechAct: run.stateBeforeReload.speechAct,
    parsedNegative: run.stateBeforeReload.parsedNegative,
    structuredIngestCallsForNegative: run.stateBeforeReload.structuredIngestCallsForNegative,
    edgesBeforeReload: run.stateBeforeReload.edges,
    directAnswerBeforeReload: run.stateBeforeReload.directAnswer,
    directLocatorAnswerBeforeReload: run.stateBeforeReload.directLocatorAnswer,
    allRelevantNodesFlushed: run.stateBeforeReload.allRelevantNodesFlushed,
    replyAfterReload: run.afterReload.reply,
    locatorReplyAfterReload: run.afterReload.locatorReply,
    reasoningCallsAfterReload: run.afterReload.reasoningCalls,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "pre-change main", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "candidate", candidateUrl));

  const baselineSilentlyKeepsPositive =
    normalize(baseline.replyAfterReload).includes("stored assertion") &&
    normalize(baseline.replyAfterReload).includes("pressure") &&
    !normalize(baseline.replyAfterReload).includes("not measure");
  const baselineDoesNotRepresentNegativePolarity =
    !(baseline.edgesBeforeReload || []).some(edge =>
      edge.relation.includes("not") || edge.target.includes("not measure")
    );

  const gates = {
    baselineReproducesNegativeAssertionGap:
      baselineSilentlyKeepsPositive && baselineDoesNotRepresentNegativePolarity,
    candidateDoesNotClaimNegativeAsPositive:
      !normalize(candidate.replyAfterReload).includes("stored assertion") ||
      !normalize(candidate.replyAfterReload).includes("pressure"),
    candidateSurfacesTheContradictionOrNegation:
      /conflict|not|does not|negative|contradict/i.test(candidate.replyAfterReload),
    candidateDoesNotInventTheUnit:
      !normalize(candidate.locatorReplyAfterReload).includes("kilopascals"),
    candidateUsesStructuredHandling:
      candidate.reasoningCallsAfterReload === 0 && candidate.allRelevantNodesFlushed,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B comparing the exact main commit immediately before this PR with the candidate. A positive fact is submitted, followed by a natural-language negative statement using 'does not'. Both go through real AgentCore.handleUser(). The test captures DialogueManager speech-act classification, BitwiseGrammarClassifier output, structured ingestion calls, graph edges, memory answers, production persistence, and normal chat after a full IndexedDB reload. The candidate must not present the original positive fact as unqualified truth after the denial or infer the unit from unrelated state. This is a narrow negative-assertion regression test, not a general negation benchmark.",
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ baseline, candidate, gates, promotionEligible: report.promotionEligible, report: reportPath }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[negated-fact-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
