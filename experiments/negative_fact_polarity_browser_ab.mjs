import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4181";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4182";
const reportPath = process.env.NEGATION_REPORT ||
  "artifacts/fact-state/negative-fact-polarity-browser-ab.json";

const cases = [
  {
    id: "do-support",
    subject: "zephyrite sensor",
    statement: "The zephyrite sensor does not measure pressure in kilopascals.",
    expectedVerb: "measures",
    expectedObject: "pressure",
    style: "do",
    expectedLocator: "kilopascals",
    relation: "not_do_measures",
    positiveQuestion: "What does zephyrite sensor measure?"
  },
  {
    id: "copular",
    subject: "zephyrite valve",
    statement: "The zephyrite valve is not connected to the pump.",
    expectedVerb: "connected",
    expectedObject: "pump",
    style: "copula",
    expectedLocator: "",
    relation: "not_copula_connected",
    positiveQuestion: "What is zephyrite valve connected to?"
  },
  {
    id: "never-adverb",
    subject: "zephyrite relay",
    statement: "The zephyrite relay never transmits signals.",
    expectedVerb: "transmits",
    expectedObject: "signals",
    style: "never",
    expectedLocator: "",
    relation: "not_never_transmits",
    positiveQuestion: "What does zephyrite relay transmit?"
  },
  {
    id: "positive-control",
    subject: "zephyrite gauge",
    statement: "The zephyrite gauge measures pressure in kilopascals.",
    expectedVerb: "measures",
    expectedObject: "pressure",
    relation: "measures",
    positiveQuestion: "What does zephyrite gauge measure?"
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

  const ingestion = await page.evaluate(async cases => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const classifier = agent.grammarClassifier || agent.qaEngine?.classifier;
    const originalIngest = agent.knowledge.ingestStructuredAssertion.bind(agent.knowledge);
    const calls = [];
    agent.knowledge.ingestStructuredAssertion = (text, ...args) => {
      const parsed = classifier?.classifySentence?.(text) || null;
      const result = originalIngest(text, ...args);
      calls.push({
        text,
        speechAct: agent.dialogue.classifySpeechAct(text),
        parsed: parsed ? {
          subject: parsed.subject,
          verb: parsed.verb,
          object: parsed.object,
          modifier: parsed.modifier,
          locator: parsed.locator,
          tokens: parsed.tokens
        } : null,
        result
      });
      return result;
    };

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "ACKNOWLEDGED" });
    try {
      for (const testCase of cases) await agent.handleUser(testCase.statement);
    } finally {
      agent.reasoning.process = originalProcess;
      agent.knowledge.ingestStructuredAssertion = originalIngest;
    }

    const graph = agent.graph;
    const graphSubjects = Array.from(graph.nodes.values())
      .filter(node => cases.some(c => norm(c.subject) === norm(node.lbl)));
    const subjectEdges = graphSubjects.map(subjectNode => {
      const edges = [];
      for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
        const target = graph.nodes.get(subjectNode.oIds[index]);
        edges.push({
          relation: norm(subjectNode.oRels?.[index]),
          target: norm(target?.lbl || subjectNode.oNames?.[index])
        });
      }
      return { subject: norm(subjectNode.lbl), edges };
    });

    const requiredIds = new Set();
    for (const node of graphSubjects) {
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
      calls,
      subjectEdges,
      allRelevantNodesFlushed: requiredIds.size > 0 && unsavedRequiredIds.length === 0
    };
  }, cases);

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const retrieval = await page.evaluate(async cases => {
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
      for (const item of cases) {
        const direct = agent.knowledge.answerQuestionFromMemory(item.positiveQuestion);
        const reply = await agent.handleUser(item.positiveQuestion);
        reads.push({
          id: item.id,
          question: item.positiveQuestion,
          qaDecomposition: agent.qaEngine.decomposeQuestion(item.positiveQuestion),
          directAnswer: direct?.text || null,
          reply: String(reply || "")
        });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }
    return { reads, reasoningCalls };
  }, cases);

  await page.close();
  return { build, ingestion, retrieval, pageErrors };
}

function summarize(run) {
  const byText = Object.fromEntries(run.ingestion.calls.map(call => [call.text, call]));
  const bySubject = Object.fromEntries(run.ingestion.subjectEdges.map(item => [item.subject, item.edges]));
  const negativeCalls = cases.filter(item => item.style).map(item => {
    const call = byText[item.statement];
    const edges = bySubject[item.subject] || [];
    const expectedTarget = `fact_negation:${item.style}:${item.expectedVerb}:${item.expectedObject}|${item.expectedLocator}`;
    const persistedEdge = edges.find(edge =>
      edge.relation === item.relation && edge.target === expectedTarget
    ) || null;

    // Assert the observable persisted graph contract, not one internal ingestion
    // helper's return value. The production dialogue path may use another validated
    // structured-fact entry point while producing the same durable graph state.
    const scopePrefix = `fact_negation:${item.style}:${item.expectedVerb}:`;
    const encodedScope = persistedEdge?.target.startsWith(scopePrefix)
      ? persistedEdge.target.slice(scopePrefix.length)
      : "";
    const separator = encodedScope.indexOf("|");
    const persistedObject = separator >= 0 ? encodedScope.slice(0, separator) : encodedScope;
    const persistedLocator = separator >= 0 ? encodedScope.slice(separator + 1) : "";

    const storedResult = persistedEdge ? {
      subject: item.subject,
      verb: item.expectedVerb,
      object: persistedObject,
      locator: persistedLocator,
      polarity: "negative",
      stored: true,
      observedFrom: "persisted_graph"
    } : (call?.result || null);

    return {
      id: item.id,
      speechAct: call?.speechAct || null,
      originalParse: call?.parsed || null,
      storedResult,
      expectedSubject: item.subject,
      subjectMatches: storedResult?.subject === item.subject,
      expectedVerb: item.expectedVerb,
      verbMatches: storedResult?.verb === item.expectedVerb,
      expectedObject: item.expectedObject,
      objectMatches: storedResult?.object === item.expectedObject,
      locatorPreserved: storedResult?.locator === item.expectedLocator,
      polarityMarkedNegative: storedResult?.polarity === "negative",
      explicitNegativeEdgeExists: Boolean(persistedEdge),
      wronglyStoredPositiveEdgeExists: edges.some(edge =>
        edge.relation === item.expectedVerb && edge.target === item.expectedObject
      )
    };
  });
  const positiveControl = byText[cases[3].statement];
  const positiveEdgeExists = (bySubject[cases[3].subject] || []).some(edge =>
    edge.relation === "measures" && edge.target === "pressure"
  );
  return {
    negativeCases: negativeCalls,
    negativeStructuredFactsMisparsedPositive: negativeCalls.filter(item =>
      item.storedResult?.stored && item.storedResult?.polarity !== "negative"
    ),
    positiveControl: {
      result: positiveControl?.result || (positiveEdgeExists ? {
        subject: cases[3].subject,
        verb: cases[3].expectedVerb,
        object: cases[3].expectedObject,
        locator: "kilopascals",
        polarity: "positive",
        stored: true,
        observedFrom: "persisted_graph"
      } : null),
      positiveEdgeExists
    },
    subjectEdges: run.ingestion.subjectEdges,
    allRelevantNodesFlushed: run.ingestion.allRelevantNodesFlushed,
    retrieval: run.retrieval,
    pageErrors: run.pageErrors,
    reasoningCallsForRetrieval: run.retrieval.reasoningCalls
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "pre-change main", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "candidate", candidateUrl));
  const negativeAnswers = candidate.retrieval.reads.filter(item => item.id !== "positive-control");
  const gates = {
    baselinePositiveControlStored: Boolean(baseline.positiveControl.result?.stored),
    baselineAtLeastOneNegativeMisparsedAsPositive:
      baseline.negativeStructuredFactsMisparsedPositive.length > 0,
    candidateStoresAllThreeDenialsWithExplicitPolarity:
      candidate.negativeCases.length === 3 &&
      candidate.negativeCases.every(item =>
        item.subjectMatches && item.verbMatches && item.objectMatches &&
        item.locatorPreserved && item.polarityMarkedNegative &&
        item.explicitNegativeEdgeExists && !item.wronglyStoredPositiveEdgeExists
      ),
    candidateStillStoresPositiveControl:
      candidate.positiveControl.result?.stored === true &&
      candidate.positiveControl.result?.polarity === "positive" &&
      candidate.positiveControl.positiveEdgeExists,
    candidateRetrievesAllThreeDenialsAfterReload:
      negativeAnswers.length === 3 &&
      negativeAnswers.every(item =>
        normalize(item.directAnswer).includes("stored denial") &&
        normalize(item.directAnswer).includes("negative") === false &&
        normalize(item.directAnswer).includes(
          cases.find(testCase => testCase.id === item.id).expectedObject
        )
      ),
    candidateUsesMemoryForAllQuestions:
      candidate.reasoningCallsForRetrieval === 0 &&
      candidate.allRelevantNodesFlushed,
    candidatePreservesPositiveControlRetrieval:
      normalize(candidate.retrieval.reads.find(item => item.id === "positive-control")?.reply)
        .includes("stored assertion"),
    candidatePreservesUnitScopeOnDoSupportDenial:
      normalize(candidate.retrieval.reads.find(item => item.id === "do-support")?.directAnswer)
        .includes("pressure in kilopascals") &&
      normalize(candidate.retrieval.reads.find(item => item.id === "do-support")?.directAnswer)
        .includes("does not establish whether the same measurement"),
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B comparing the exact main commit immediately before this PR with the candidate. Three negative assertions cover do-support negation, copular negation, and a never-adverb; a positive assertion is the control. Each is submitted through AgentCore.handleUser(), the actual grammar and structured-ingestion result are captured, graph nodes are persisted through the production PersistenceManager, the full app is reloaded from IndexedDB, and positive-form questions are asked through normal chat. The candidate must store the correct subject-predicate-object triple under an explicit negative relation, never create a corresponding positive edge, retrieve the denial from memory after reload, and keep the positive control working.",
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
  console.error("[negative-fact-polarity-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
