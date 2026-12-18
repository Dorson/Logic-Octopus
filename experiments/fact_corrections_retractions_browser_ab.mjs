import { chromium } from "playwright";

const baselineUrl = process.env.FACT_STATE_BASELINE_URL || "http://127.0.0.1:4176";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const reportPath = process.env.FACT_STATE_REPORT ||
  "artifacts/fact-state/fact-correction-retraction-browser-ab.json";
const HANDLE_USER_TIMEOUT_MS = Number(process.env.FACT_STATE_HANDLE_USER_TIMEOUT_MS || 20000);
const PAGE_EVALUATION_TIMEOUT_MS = Number(process.env.FACT_STATE_EVALUATION_TIMEOUT_MS || 180000);

async function evaluateWithDeadline(page, callback, argument, label) {
  let timer;
  let timedOut = false;
  const startedAt = Date.now();
  console.log(`[fact-state-ab] ${label}: started`);
  try {
    const result = await Promise.race([
      page.evaluate(callback, argument),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error(`[fact-state-ab] ${label} exceeded ${PAGE_EVALUATION_TIMEOUT_MS}ms`));
        }, PAGE_EVALUATION_TIMEOUT_MS);
      })
    ]);
    console.log(`[fact-state-ab] ${label}: completed in ${Date.now() - startedAt}ms`);
    return result;
  } catch (error) {
    // A failed/timed-out evaluation may leave a handleUser promise running in-page.
    // Close the page before propagating the diagnostic to prevent orphan cognition.
    await page.close().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const cases = [
  {
    id: "clarification",
    subject: "zephyrite sensor",
    initial: "The zephyrite sensor measures pressure in kilopascals.",
    update: "To clarify, the zephyrite sensor measures temperature in degrees Celsius.",
    question: "What does zephyrite sensor measure?",
    before: "pressure",
    after: "temperature"
  },
  {
    id: "correction-prefix",
    subject: "zephyrite meter",
    initial: "The zephyrite meter measures voltage in volts.",
    update: "Correction: The zephyrite meter measures current in amperes.",
    question: "What does zephyrite meter measure?",
    before: "voltage",
    after: "current"
  },
  {
    id: "retraction",
    subject: "zephyrite relay",
    initial: "The zephyrite relay transmits signals in megahertz.",
    update: "Retract: The zephyrite relay transmits signals in megahertz.",
    question: "What does zephyrite relay transmit?",
    before: "signals",
    after: null
  },
  {
    id: "conflict",
    subject: "zephyrite compass",
    initial: "The zephyrite compass measures wind speed in knots.",
    update: "The zephyrite compass measures direction in degrees.",
    question: "What does zephyrite compass measure?",
    before: "wind speed",
    after: null
  }
];

const normalize = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();

async function waitForAgent(page) {
  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted),
    null,
    { timeout: 120000 }
  );
}

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(30000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const beforeReload = await evaluateWithDeadline(page, async ({ cases, handleUserTimeoutMs }) => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const withDeadline = async (promise, label, timeoutMs = handleUserTimeoutMs) => {
      let timer;
      try {
        return await Promise.race([
          promise,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`[fact-state-ab] ${label} exceeded ${timeoutMs}ms`)), timeoutMs);
          })
        ]);
      } finally {
        clearTimeout(timer);
      }
    };
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const classifier = agent.grammarClassifier || agent.qaEngine?.classifier;
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    let reasoningCalls = 0;
    agent.reasoning.process = async () => {
      reasoningCalls++;
      return { text: "GENERAL_FALLBACK" };
    };

    const readState = testCase => {
      const id = window.LogicOctopusUtils?.hash
        ? window.LogicOctopusUtils.hash(testCase.subject)
        : null;
      const subjectNode = Array.from(agent.graph.nodes.values()).find(
        node => norm(node.lbl) === testCase.subject
      );
      const edges = [];
      if (subjectNode) {
        for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
          const target = agent.graph.nodes.get(subjectNode.oIds[index]);
          edges.push({
            relation: norm(subjectNode.oRels?.[index]),
            target: norm(target?.lbl || subjectNode.oNames?.[index])
          });
        }
      }
      return { subjectNodeFound: !!subjectNode, edges };
    };

    const run = [];
    try {
      for (const testCase of cases) {
        const initialSpeechAct = agent.dialogue.classifySpeechAct(testCase.initial);
        const initialParse = classifier?.classifySentence?.(testCase.initial) || null;
        await withDeadline(agent.handleUser(testCase.initial), `${testCase.id}: initial handleUser`);
        const stateAfterInitial = readState(testCase);

        const queryAfterInitial = agent.knowledge.answerQuestionFromMemory(testCase.question);
        const updateSpeechAct = agent.dialogue.classifySpeechAct(testCase.update);
        const updateParse = classifier?.classifySentence?.(testCase.update) || null;
        const ingestCalls = [];
        const originalStructuredIngest = agent.knowledge.ingestStructuredAssertion.bind(agent.knowledge);
        agent.knowledge.ingestStructuredAssertion = (...args) => {
          ingestCalls.push(String(args[0] || ""));
          return originalStructuredIngest(...args);
        };

        try {
          await withDeadline(agent.handleUser(testCase.update), `${testCase.id}: correction/retraction handleUser`);
        } finally {
          agent.knowledge.ingestStructuredAssertion = originalStructuredIngest;
        }

        const stateAfterUpdate = readState(testCase);
        const queryAfterUpdate = agent.knowledge.answerQuestionFromMemory(testCase.question);

        run.push({
          id: testCase.id,
          subject: testCase.subject,
          initialSpeechAct,
          initialParse: initialParse ? {
            subject: initialParse.subject, verb: initialParse.verb,
            object: initialParse.object, locator: initialParse.locator
          } : null,
          initialState: stateAfterInitial,
          queryAfterInitial: queryAfterInitial?.text || null,
          update: testCase.update,
          updateSpeechAct,
          updateParse: updateParse ? {
            subject: updateParse.subject, verb: updateParse.verb,
            object: updateParse.object, locator: updateParse.locator
          } : null,
          structuredIngestCallsForUpdate: ingestCalls.length,
          stateAfterUpdate,
          queryAfterUpdate: queryAfterUpdate?.text || null,
          reasoningCallsAfterUpdate: reasoningCalls
        });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }

    // Flush only the four subjects and their currently linked targets through
    // the production PersistenceManager, leaving unrelated graph writes queued.
    const graph = agent.graph;
    const requiredIds = new Set();
    for (const testCase of cases) {
      const subjectNode = Array.from(graph.nodes.values()).find(
        node => norm(node.lbl) === testCase.subject
      );
      if (!subjectNode) continue;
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
      await withDeadline(agent.persistence.saveDirty(), "persistence saveDirty", 30000);
      for (const id of deferredDirtyIds) dirtySet.add(id);
    }
    const unsavedRequiredIds = dirtySet
      ? Array.from(requiredIds).filter(id => dirtySet.has(id))
      : [];

    return {
      cases: run,
      reasoningCallsForUpdates: reasoningCalls,
      persistedNodeCount: requiredIds.size,
      allRelevantNodesFlushed: requiredIds.size > 0 && unsavedRequiredIds.length === 0,
      unsavedRequiredIds,
      deferredDirtyCount: deferredDirtyIds.length
    };
  }, { cases, handleUserTimeoutMs: HANDLE_USER_TIMEOUT_MS }, `${build}: before-reload state transition`);

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const afterReload = await evaluateWithDeadline(page, async ({ cases, handleUserTimeoutMs }) => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const withDeadline = async (promise, label) => {
      let timer;
      try {
        return await Promise.race([
          promise,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`[fact-state-ab] ${label} exceeded ${handleUserTimeoutMs}ms`)), handleUserTimeoutMs);
          })
        ]);
      } finally {
        clearTimeout(timer);
      }
    };
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const reads = [];
    let reasoningCalls = 0;
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => {
      reasoningCalls++;
      return { text: "GENERAL_FALLBACK" };
    };

    try {
      for (const testCase of cases) {
        const subjectNode = Array.from(agent.graph.nodes.values()).find(
          node => norm(node.lbl) === testCase.subject
        );
        const edges = [];
        if (subjectNode) {
          for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
            const target = agent.graph.nodes.get(subjectNode.oIds[index]);
            edges.push({
              relation: norm(subjectNode.oRels?.[index]),
              target: norm(target?.lbl || subjectNode.oNames?.[index])
            });
          }
        }
        const reply = await withDeadline(agent.handleUser(testCase.question), `${testCase.id}: retrieval handleUser`);
        reads.push({
          id: testCase.id,
          subjectNodeFound: !!subjectNode,
          edges,
          reply: String(reply || ""),
          expectedAfter: testCase.after,
          containsExpectedAfter: testCase.after
            ? norm(reply).includes(norm(testCase.after))
            : false
        });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }

    return { reads, reasoningCalls };
  }, { cases, handleUserTimeoutMs: HANDLE_USER_TIMEOUT_MS }, `${build}: after-reload retrieval`);

  await page.close();
  return { build, beforeReload, afterReload, pageErrors };
}

function summarize(run) {
  const byId = Object.fromEntries(run.beforeReload.cases.map(item => [item.id, item]));
  const reload = Object.fromEntries(run.afterReload.reads.map(item => [item.id, item]));
  return {
    cases: run.beforeReload.cases.map(item => ({
      id: item.id,
      initialSpeechAct: item.initialSpeechAct,
      initialParse: item.initialParse,
      queryAfterInitial: item.queryAfterInitial,
      updateSpeechAct: item.updateSpeechAct,
      updateParse: item.updateParse,
      structuredIngestCallsForUpdate: item.structuredIngestCallsForUpdate,
      edgesAfterUpdate: item.stateAfterUpdate.edges,
      queryAfterUpdate: item.queryAfterUpdate,
      afterReloadEdges: reload[item.id]?.edges || [],
      afterReloadReply: reload[item.id]?.reply || "",
      afterReloadContainsExpected: reload[item.id]?.containsExpectedAfter || false
    })),
    updatesSentToStructuredIngest: run.beforeReload.cases.filter(x => x.structuredIngestCallsForUpdate > 0).length,
    allRelevantNodesFlushed: run.beforeReload.allRelevantNodesFlushed,
    reasoningCallsForUpdates: run.beforeReload.reasoningCallsForUpdates,
    reasoningCallsAfterReload: run.afterReload.reasoningCalls,
    pageErrors: run.pageErrors,
    byId
  };
}

async function closeBrowserBounded(browser, timeoutMs = 5000) {
  let timer;
  const closePromise = browser.close().then(
    () => true,
    error => {
      console.error("[browser-ab] browser.close() rejected:", error?.message || error);
      return true;
    },
  );
  try {
    return await Promise.race([
      closePromise,
      new Promise(resolve => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = await probeBuild(browser, "pre-change main", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);
  const b = summarize(baseline);
  const c = summarize(candidate);

  const by = (summary, id) => summary.cases.find(item => item.id === id);
  const gets = (summary, id, label, relation = "measures") => {
    const item = by(summary, id);
    return item?.afterReloadEdges.some(edge =>
      edge.relation === relation && edge.target === label
    ) || false;
  };
  const locatorGets = (summary, id, label, object) => {
    const item = by(summary, id);
    return item?.afterReloadEdges.some(edge =>
      edge.relation === `measures_in:${object}` &&
      edge.target === `fact_locator:${object}|${label}`
    ) || false;
  };

  const gates = {
    baselineFailsExplicitClarification:
      gets(b, "clarification", "pressure") &&
      !gets(b, "clarification", "temperature"),
    baselineFailsCorrectionPrefix:
      !gets(b, "correction-prefix", "current"),
    baselineFailsRetraction:
      gets(b, "retraction", "signals", "transmits"),
    baselinePreservesConflictingAssertionsAsAmbiguous:
      (by(b, "conflict")?.afterReloadEdges || []).filter(edge => edge.relation === "measures").length >= 2 &&
      !by(b, "conflict")?.afterReloadReply.toLowerCase().includes("wind speed") &&
      !by(b, "conflict")?.afterReloadReply.toLowerCase().includes("direction"),
    candidateAppliesClarificationAndPersists:
      gets(c, "clarification", "temperature") &&
      !gets(c, "clarification", "pressure") &&
      locatorGets(c, "clarification", "degrees celsius", "temperature"),
    candidateAppliesCorrectionPrefixAndPersists:
      gets(c, "correction-prefix", "current") &&
      !gets(c, "correction-prefix", "voltage") &&
      locatorGets(c, "correction-prefix", "amperes", "current"),
    candidateRetractsFactAndPersists:
      !gets(c, "retraction", "signals", "transmits") &&
      !by(c, "retraction")?.afterReloadReply.toLowerCase().includes("signals"),
    candidateReturnsBothConflictingValuesForClarification:
      (by(c, "conflict")?.afterReloadEdges || []).filter(edge => edge.relation === "measures").length >= 2 &&
      by(c, "conflict")?.afterReloadReply.toLowerCase().includes("conflicting") &&
      by(c, "conflict")?.afterReloadReply.toLowerCase().includes("wind speed") &&
      by(c, "conflict")?.afterReloadReply.toLowerCase().includes("direction"),
    allCandidateRelevantNodesFlushed: c.allRelevantNodesFlushed,
    noBrowserPageErrors: baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B comparing the exact main commit immediately before this PR with the candidate. Each side submits four pairs of user turns through real AgentCore.handleUser(): a To-clarify correction, a Correction:-prefixed correction, an explicit Retract:-prefixed fact retraction, and two conflicting plain assertions. Only free-form response generation is stubbed for fact/update turns. Tests inspect typed graph edges and the actual memory answer path, flush the relevant nodes through production PersistenceManager, reload the full app from IndexedDB, and query via normal chat. Conflicting assertions must remain ambiguous rather than returning an arbitrary claim. This is a deterministic structured-memory state-transition benchmark, not a general NLU benchmark or truth-verification test.",
    baseline: b,
    candidate: c,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: b.cases,
    candidate: c.cases,
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[fact-state-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  const closed = await closeBrowserBounded(browser);
  if (!closed) {
    console.error("[browser-ab] Chromium shutdown exceeded 5000ms after page cleanup; force-exiting with the test result.");
    process.exit(process.exitCode ?? 0);
  }
}
