import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4181";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const reportPath = process.env.POLARITY_TRANSITION_REPORT ||
  "artifacts/fact-state/polarity-conflict-transitions-browser-ab.json";

const scenarios = [
  {
    id: "retract-denial",
    subject: "zephyrite sensor",
    positive: "The zephyrite sensor measures pressure in kilopascals.",
    negative: "The zephyrite sensor does not measure pressure in kilopascals.",
    transition: "Retract: The zephyrite sensor does not measure pressure in kilopascals.",
    question: "What does zephyrite sensor measure?",
    object: "pressure",
    positiveRelation: "measures",
    negativeRelation: "not_do_measures",
    negativeTarget: "fact_negation:do:measures:pressure|kilopascals",
    locatorRelation: "measures_unit:pressure",
    locatorTarget: "fact_locator:pressure|kilopascals",
    transitionKind: "retraction"
  },
  {
    id: "correct-denial",
    subject: "zephyrite meter",
    positive: "The zephyrite meter measures voltage in volts.",
    negative: "The zephyrite meter does not measure voltage in volts.",
    transition: "Correction: The zephyrite meter measures voltage in volts.",
    question: "What does zephyrite meter measure?",
    object: "voltage",
    positiveRelation: "measures",
    negativeRelation: "not_do_measures",
    negativeTarget: "fact_negation:do:measures:voltage|volts",
    locatorRelation: "measures_unit:voltage",
    locatorTarget: "fact_locator:voltage|volts",
    transitionKind: "correction"
  }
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

  const stateChanges = await page.evaluate(async scenarios => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const agent = window.Octopus;
    const { ErrorHandler } = await import("/src/utils/ErrorHandler.js");
    const capturedErrors = [];
    const originalHandleError = ErrorHandler.handleError;
    ErrorHandler.handleError = function (...args) {
      const error = args[1] instanceof Error ? args[1] : (args[0] instanceof Error ? args[0] : null);
      capturedErrors.push({
        module: typeof args[0] === "string" ? args[0] : "unknown",
        message: error?.message || String(args[1] || args[0] || ""),
        stack: error?.stack || null,
        context: args[2] || {}
      });
      return originalHandleError.apply(this, args);
    };
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    let reasoningCallsDuringTransitions = 0;
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => {
      reasoningCallsDuringTransitions++;
      return { text: "ACKNOWLEDGED" };
    };

    const results = [];
    try {
      for (const scenario of scenarios) {
        await agent.handleUser(scenario.positive);
        await agent.handleUser(scenario.negative);

        const beforeTransitionDirect =
          agent.knowledge.answerQuestionFromMemory(scenario.question);
        const beforeTransitionReply = await agent.handleUser(scenario.question);

        const subjectNodeBefore = Array.from(agent.graph.nodes.values()).find(
          node => norm(node.lbl) === scenario.subject
        );
        const beforeEdges = [];
        if (subjectNodeBefore) {
          for (let index = 0; index < (subjectNodeBefore.oIds || []).length; index++) {
            const target = agent.graph.nodes.get(subjectNodeBefore.oIds[index]);
            beforeEdges.push({
              relation: norm(subjectNodeBefore.oRels?.[index]),
              target: norm(target?.lbl || subjectNodeBefore.oNames?.[index])
            });
          }
        }

        const transitionReply = await agent.handleUser(scenario.transition);
        const subjectNodeAfter = Array.from(agent.graph.nodes.values()).find(
          node => norm(node.lbl) === scenario.subject
        );
        const afterEdges = [];
        if (subjectNodeAfter) {
          for (let index = 0; index < (subjectNodeAfter.oIds || []).length; index++) {
            const target = agent.graph.nodes.get(subjectNodeAfter.oIds[index]);
            afterEdges.push({
              relation: norm(subjectNodeAfter.oRels?.[index]),
              target: norm(target?.lbl || subjectNodeAfter.oNames?.[index])
            });
          }
        }

        const afterTransitionDirect =
          agent.knowledge.answerQuestionFromMemory(scenario.question);

        results.push({
          id: scenario.id,
          transitionKind: scenario.transitionKind,
          beforeTransitionDirect: beforeTransitionDirect?.text || null,
          beforeTransitionReply: String(beforeTransitionReply || ""),
          beforeEdges,
          transitionReply: String(transitionReply || ""),
          afterEdges,
          afterTransitionDirect: afterTransitionDirect?.text || null
        });
      }
    } finally {
      agent.reasoning.process = originalProcess;
      ErrorHandler.handleError = originalHandleError;
    }

    // Persist only the two test subject nodes and their currently linked targets.
    const graph = agent.graph;
    const requiredIds = new Set();
    for (const scenario of scenarios) {
      const node = Array.from(graph.nodes.values()).find(
        item => norm(item.lbl) === scenario.subject
      );
      if (!node) continue;
      requiredIds.add(node.id);
      for (const id of node.oIds || []) requiredIds.add(id);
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
      scenarios: results,
      reasoningCallsDuringTransitions,
      capturedErrors,
      allRelevantNodesFlushed: requiredIds.size > 0 && unsavedRequiredIds.length === 0
    };
  }, scenarios);

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const retrieval = await page.evaluate(async scenarios => {
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    let reasoningCalls = 0;
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => {
      reasoningCalls++;
      return { text: "GENERAL_FALLBACK" };
    };

    const reads = [];
    try {
      for (const scenario of scenarios) {
        const direct = agent.knowledge.answerQuestionFromMemory(scenario.question);
        const reply = await agent.handleUser(scenario.question);
        reads.push({
          id: scenario.id,
          question: scenario.question,
          directAnswer: direct?.text || null,
          reply: String(reply || "")
        });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }
    return { reads, reasoningCalls };
  }, scenarios);

  await page.close();
  return { build, stateChanges, retrieval, pageErrors };
}

function summarize(run) {
  return {
    scenarios: run.stateChanges.scenarios.map(result => ({
      ...result,
      beforeEdges: result.beforeEdges,
      afterEdges: result.afterEdges
    })),
    allRelevantNodesFlushed: run.stateChanges.allRelevantNodesFlushed,
    reasoningCallsDuringTransitions: run.stateChanges.reasoningCallsDuringTransitions,
    handledErrors: run.stateChanges.capturedErrors || [],
    answersAfterReload: run.retrieval.reads,
    reasoningCallsAfterReload: run.retrieval.reasoningCalls,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "pre-negative-polarity main", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "current candidate", candidateUrl));
  const baselineById = Object.fromEntries(baseline.scenarios.map(item => [item.id, item]));
  const candidateById = Object.fromEntries(candidate.scenarios.map(item => [item.id, item]));
  const baselineReads = Object.fromEntries(baseline.answersAfterReload.map(item => [item.id, item]));
  const candidateReads = Object.fromEntries(candidate.answersAfterReload.map(item => [item.id, item]));

  const contains = (text, phrase) => normalize(text).includes(normalize(phrase));
  const hasEdge = (edges, relation, target) =>
    edges.some(edge => edge.relation === relation && edge.target === target);

  const gates = {
    baselineDoesNotUnderstandNegativePolarity:
      scenarios.every(scenario =>
        contains(baselineById[scenario.id]?.beforeTransitionReply, "stored assertion") &&
        !contains(baselineById[scenario.id]?.beforeTransitionReply, "conflicting positive and negative")
      ),
    candidateSurfacesPositiveNegativeConflict:
      scenarios.every(scenario =>
        contains(candidateById[scenario.id]?.beforeTransitionReply, "conflicting positive and negative") &&
        contains(candidateById[scenario.id]?.beforeTransitionReply, "positive") &&
        contains(candidateById[scenario.id]?.beforeTransitionReply, "negative")
      ),
    candidateRetractionRemovesOnlyNegativeAndPreservesPositive:
      !hasEdge(candidateById["retract-denial"]?.afterEdges || [], "not_do_measures", "fact_negation:do:measures:pressure|kilopascals") &&
      hasEdge(candidateById["retract-denial"]?.afterEdges || [], "measures", "pressure") &&
      hasEdge(candidateById["retract-denial"]?.afterEdges || [], "measures_unit:pressure", "fact_locator:pressure|kilopascals") &&
      contains(candidateById["retract-denial"]?.transitionReply, "retracted stored assertion"),
    candidateCorrectionRemovesNegativeAndStoresPositive:
      !hasEdge(candidateById["correct-denial"]?.afterEdges || [], "not_do_measures", "fact_negation:do:measures:voltage|volts") &&
      hasEdge(candidateById["correct-denial"]?.afterEdges || [], "measures", "voltage") &&
      hasEdge(candidateById["correct-denial"]?.afterEdges || [], "measures_unit:voltage", "fact_locator:voltage|volts") &&
      contains(candidateById["correct-denial"]?.transitionReply, "updated stored assertion"),
    candidateTransitionsHaveNoHandledErrors:
      candidate.handledErrors.length === 0,
    bothTransitionsPersistAcrossReload:
      scenarios.every(scenario =>
        contains(candidateReads[scenario.id]?.directAnswer, "stored memory says") &&
        contains(candidateReads[scenario.id]?.directAnswer, scenario.object)
      ),
    candidateUsesMemoryAfterReload:
      candidate.reasoningCallsAfterReload === 0 &&
      candidate.allRelevantNodesFlushed,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B comparing main before polarity-aware fact storage with the candidate. Main treats unsupported negative clauses as malformed positive/parser content and fails to surface a positive-negative contradiction; the candidate must surface that contradiction. The test then retracts the negative claim for the first subject and corrects it for the second, checks that only the negative claim disappears, verifies successful user-facing transition responses, captures handled application exceptions, flushes the affected graph nodes through production PersistenceManager, reloads IndexedDB, and queries through normal chat.",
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
  console.error("[polarity-transitions-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
