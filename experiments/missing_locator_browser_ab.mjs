import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4177";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.MISSING_LOCATOR_REPORT ||
  "artifacts/fact-state/missing-locator-browser-ab.json";

const facts = [
  "The zephyrite sensor measures pressure in kilopascals.",
  "The zephyrite sensor measures battery status."
];
const questions = [
  { text: "Who measures pressure?", kind: "known-unit-recall", expected: "kilopascals" },
  { text: "Where does zephyrite sensor measure battery status?", kind: "missing-physical-location", expected: "no physical location is recorded" },
  { text: "What does zephyrite sensor measure?", kind: "object-conflict", expected: "conflicting" }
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

  const storage = await page.evaluate(async facts => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "ACKNOWLEDGED" });
    try {
      for (const fact of facts) await agent.handleUser(fact);
    } finally {
      agent.reasoning.process = originalProcess;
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
      requiredNodeCount: requiredIds.size,
      allRelevantNodesFlushed: requiredIds.size > 0 && unsavedRequiredIds.length === 0,
      unsavedRequiredIds
    };
  }, facts);

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const retrieval = await page.evaluate(async questions => {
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
        const direct = agent.knowledge.answerQuestionFromMemory(question.text);
        const reply = await agent.handleUser(question.text);
        reads.push({
          ...question,
          directAnswer: direct?.text || null,
          reply: String(reply || "")
        });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }
    return { reads, reasoningCalls };
  }, questions);

  await page.close();
  return { build, storage, retrieval, pageErrors };
}

function summarize(run) {
  return {
    edges: run.storage.edges,
    allRelevantNodesFlushed: run.storage.allRelevantNodesFlushed,
    answers: run.retrieval.reads.map(item => ({
      question: item.text,
      kind: item.kind,
      directAnswer: item.directAnswer,
      reply: item.reply,
      containsExpected: normalize(item.reply).includes(normalize(item.expected))
    })),
    reasoningCalls: run.retrieval.reasoningCalls,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "pre-change main", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "candidate", candidateUrl));
  const b = baseline.answers;
  const c = candidate.answers;

  const gates = {
    baselineCannotRecallTypedMeasurementUnit:
      b[0]?.reply === "GENERAL_FALLBACK" &&
      b[0]?.directAnswer === null,
    baselineFallsBackForMissingPhysicalLocation:
      b[1]?.reply === "GENERAL_FALLBACK" &&
      b[1]?.directAnswer === null,
    baselineFallsBackForBothUnsupportedReads:
      baseline.reasoningCalls === 2,
    candidateRecallsKnownMeasurementUnit:
      c[0]?.containsExpected === true &&
      normalize(c[0]?.reply).includes("zephyrite sensor") &&
      normalize(c[0]?.reply).includes("kilopascals") &&
      normalize(c[0]?.reply).includes("stored memory"),
    candidateStatesLocatorAbsenceExplicitly:
      c[1]?.containsExpected === true &&
      normalize(c[1]?.reply).includes("battery status") &&
      normalize(c[1]?.reply).includes("no physical location is recorded") &&
      !normalize(c[1]?.reply).includes("kilopascals"),
    candidatePreservesObjectConflict:
      normalize(c[2]?.reply).includes("conflicting") &&
      normalize(c[2]?.reply).includes("pressure") &&
      normalize(c[2]?.reply).includes("battery status"),
    candidateUsesMemoryForAllQuestions:
      candidate.reasoningCalls === 0 &&
      candidate.allRelevantNodesFlushed,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B comparing the exact main commit immediately before this PR with the candidate. A subject/predicate has two object values: one assertion supplies a measurement unit, the other supplies no qualifier. Assertions are submitted through real AgentCore.handleUser(), graph nodes are flushed through production PersistenceManager, the full app reloads from IndexedDB, and three questions are asked through normal chat: a subject query to recall the known unit, a physical where-query for the object with no location, and an open-ended object query to check conflict preservation. The candidate must recall the unit without treating it as a place, explicitly report that no physical location is recorded for the second object, and preserve the object conflict.",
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
  console.error("[missing-locator-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
