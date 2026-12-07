import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4177";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.LOCATOR_PAIRING_REPORT ||
  "artifacts/fact-state/locator-pairing-browser-ab.json";

const facts = [
  "The zephyrite compass measures wind speed in knots.",
  "The zephyrite compass measures direction in degrees."
];
const questions = [
  { text: "Where does zephyrite compass measure wind speed?", expected: "knots", excluded: "degrees" },
  { text: "Where does zephyrite compass measure direction?", expected: "degrees", excluded: "knots" },
  { text: "What does zephyrite compass measure?", expected: null, excluded: null }
];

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

  const stateBeforeReload = await page.evaluate(async ({ facts, questions }) => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "GENERAL_FALLBACK" });
    try {
      for (const fact of facts) await agent.handleUser(fact);
    } finally {
      agent.reasoning.process = originalProcess;
    }

    const graph = agent.graph;
    const subjectNode = Array.from(graph.nodes.values()).find(
      node => norm(node.lbl) === "zephyrite compass"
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

    const directAnswers = questions.map(question => ({
      question: question.text,
      answer: agent.knowledge.answerQuestionFromMemory(question.text)?.text || null
    }));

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
      edges,
      directAnswers,
      relevantNodeCount: requiredIds.size,
      allRelevantNodesFlushed: requiredIds.size > 0 && unsavedRequiredIds.length === 0,
      unsavedRequiredIds
    };
  }, { facts, questions });

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const afterReload = await page.evaluate(async questions => {
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    let reasoningCalls = 0;
    agent.reasoning.process = async () => {
      reasoningCalls++;
      return { text: "GENERAL_FALLBACK" };
    };

    const reads = [];
    try {
      for (const question of questions) {
        const reply = await agent.handleUser(question.text);
        reads.push({ ...question, reply: String(reply || "") });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }
    return { reads, reasoningCalls };
  }, questions);

  await page.close();
  return { build, stateBeforeReload, afterReload, pageErrors };
}

function summarize(run) {
  return {
    edgesBeforeReload: run.stateBeforeReload.edges,
    directAnswersBeforeReload: run.stateBeforeReload.directAnswers,
    allRelevantNodesFlushed: run.stateBeforeReload.allRelevantNodesFlushed,
    answersAfterReload: run.afterReload.reads.map(item => ({
      question: item.text,
      expected: item.expected,
      excluded: item.excluded,
      reply: item.reply,
      containsExpected: item.expected
        ? normalize(item.reply).includes(normalize(item.expected))
        : null,
      excludesCompetingUnit: item.excluded
        ? !normalize(item.reply).includes(normalize(item.excluded))
        : null
    })),
    reasoningCallsAfterReload: run.afterReload.reasoningCalls,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "pre-change main", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "candidate", candidateUrl));
  const byQuestion = summary => summary.answersAfterReload;

  const baselineCannotPairBothUnits =
    byQuestion(baseline)[0]?.containsExpected !== true ||
    byQuestion(baseline)[1]?.containsExpected !== true;
  const candidatePairsWindSpeedWithKnots =
    byQuestion(candidate)[0]?.containsExpected === true &&
    byQuestion(candidate)[0]?.excludesCompetingUnit === true;
  const candidatePairsDirectionWithDegrees =
    byQuestion(candidate)[1]?.containsExpected === true &&
    byQuestion(candidate)[1]?.excludesCompetingUnit === true;
  const candidateStillSurfacesTheObjectConflict =
    normalize(byQuestion(candidate)[2]?.reply).includes("conflicting") &&
    normalize(byQuestion(candidate)[2]?.reply).includes("wind speed") &&
    normalize(byQuestion(candidate)[2]?.reply).includes("direction");

  const gates = {
    baselineCannotCorrectlyPairBothUnits: baselineCannotPairBothUnits,
    candidatePersistsRelevantNodes: candidate.allRelevantNodesFlushed,
    candidatePairsWindSpeedWithKnots,
    candidatePairsDirectionWithDegrees,
    candidateStillSurfacesTheObjectConflict,
    candidateUsesStructuredMemoryForAllThreeQuestions: candidate.reasoningCallsAfterReload === 0,
    noBrowserPageErrors: baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B comparing the exact main commit immediately before this PR with the candidate. Two assertions use the same subject and predicate but different objects and units. The test submits them through real AgentCore.handleUser(), checks the graph, flushes only relevant nodes through production PersistenceManager, reloads from IndexedDB, then asks each object-specific unit question plus an open-ended object question through normal chat. The candidate must pair each object with its own unit while preserving ambiguity for the open-ended conflicting question.",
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
  console.error("[fact-locator-pairing-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
