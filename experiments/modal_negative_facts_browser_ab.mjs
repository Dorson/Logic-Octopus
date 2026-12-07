import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4183";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.MODAL_NEGATION_REPORT ||
  "artifacts/fact-state/modal-negative-facts-browser-ab.json";

const cases = [
  {
    id: "cannot",
    subject: "zephyrite sensor",
    statement: "The zephyrite sensor cannot measure pressure in kilopascals.",
    expectedVerb: "measures",
    expectedObject: "pressure",
    expectedLocator: "kilopascals",
    style: "can",
    relation: "not_can_measures",
    question: "What does zephyrite sensor measure?"
  },
  {
    id: "cant",
    subject: "zephyrite gauge",
    statement: "The zephyrite gauge can't measure voltage in volts.",
    expectedVerb: "measures",
    expectedObject: "voltage",
    expectedLocator: "volts",
    style: "can",
    relation: "not_can_measures",
    question: "What does zephyrite gauge measure?"
  },
  {
    id: "positive-control",
    subject: "zephyrite meter",
    statement: "The zephyrite meter measures current in amperes.",
    expectedVerb: "measures",
    expectedObject: "current",
    expectedLocator: "amperes",
    question: "What does zephyrite meter measure?"
  },
  {
    id: "past-do-support",
    subject: "zephyrite probe",
    statement: "The zephyrite probe did not measure pressure in kilopascals.",
    expectedVerb: "measures",
    expectedObject: "pressure",
    expectedLocator: "kilopascals",
    unsupportedStyle: "do",
    relation: "not_do_measures",
    question: "What does zephyrite probe measure?",
    temporal: true
  },
  {
    id: "past-do-contraction",
    subject: "zephyrite transducer",
    statement: "The zephyrite transducer didn't measure voltage in volts.",
    expectedVerb: "measures",
    expectedObject: "voltage",
    expectedLocator: "volts",
    unsupportedStyle: "do",
    relation: "not_do_measures",
    question: "What does zephyrite transducer measure?",
    temporal: true
  },
  {
    id: "past-copula",
    subject: "zephyrite valve",
    statement: "The zephyrite valve was not connected to the pump.",
    expectedVerb: "connected",
    expectedObject: "pump",
    expectedLocator: "",
    unsupportedStyle: "copula",
    relation: "not_copula_connected",
    question: "What is zephyrite valve connected to?",
    temporal: true
  },
  {
    id: "past-copula-contraction",
    subject: "zephyrite relay",
    statement: "The zephyrite relay wasn't connected to the control unit.",
    expectedVerb: "connected",
    expectedObject: "control unit",
    expectedLocator: "",
    unsupportedStyle: "copula",
    relation: "not_copula_connected",
    question: "What is zephyrite relay connected to?",
    temporal: true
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
        parsed: parsed ? {
          subject: parsed.subject,
          verb: parsed.verb,
          object: parsed.object,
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
    const subjectEdges = [];
    for (const testCase of cases) {
      const subjectNode = Array.from(graph.nodes.values()).find(
        node => norm(node.lbl) === testCase.subject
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
      subjectEdges.push({ subject: testCase.subject, edges });
    }

    const requiredIds = new Set();
    for (const subject of subjectEdges) {
      const node = Array.from(graph.nodes.values()).find(
        item => norm(item.lbl) === subject.subject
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
      for (const testCase of cases) {
        const direct = agent.knowledge.answerQuestionFromMemory(testCase.question);
        const reply = await agent.handleUser(testCase.question);
        reads.push({
          id: testCase.id,
          question: testCase.question,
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
  const negative = cases.filter(item => item.style).map(item => {
    const call = byText[item.statement];
    const expectedTarget = `fact_negation:${item.style}:${item.expectedVerb}:${item.expectedObject}|${item.expectedLocator}`;
    return {
      id: item.id,
      parsed: call?.parsed || null,
      storedResult: call?.result || null,
      subjectMatches: call?.result?.subject === item.subject,
      verbMatches: call?.result?.verb === item.expectedVerb,
      objectMatches: call?.result?.object === item.expectedObject,
      locatorMatches: call?.result?.locator === item.expectedLocator,
      polarityMarkedNegative: call?.result?.polarity === "negative",
      explicitNegativeEdgeExists: (bySubject[item.subject] || []).some(edge =>
        edge.relation === item.relation && edge.target === expectedTarget
      ),
      wronglyStoredPositiveEdgeExists: (bySubject[item.subject] || []).some(edge =>
        edge.relation === item.expectedVerb && edge.target === item.expectedObject
      )
    };
  });
  const control = byText[cases[2].statement];
  const temporalCases = cases.filter(item => item.temporal).map(item => {
    const call = byText[item.statement];
    const expectedTarget =
      `fact_negation:${item.unsupportedStyle}:${item.expectedVerb}:${item.expectedObject}|${item.expectedLocator}`;
    const edges = bySubject[item.subject] || [];
    return {
      id: item.id,
      storedResult: call?.result || null,
      negativeEdgeExists: edges.some(edge =>
        edge.relation === item.relation && edge.target === expectedTarget
      ),
      wronglyStoredPositiveEdgeExists: edges.some(edge =>
        edge.relation === item.expectedVerb && edge.target === item.expectedObject
      )
    };
  });
  return {
    negativeCases: negative,
    temporalCases,
    negativeStructuredFactsMisparsedPositive: negative.filter(item =>
      item.storedResult?.stored && item.storedResult?.polarity !== "negative"
    ),
    positiveControl: {
      result: control?.result || null,
      positiveEdgeExists: (bySubject[cases[2].subject] || []).some(edge =>
        edge.relation === "measures" && edge.target === "current"
      )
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
  const baseline = summarize(await probeBuild(browser, "pre-modal-negation main", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "candidate", candidateUrl));
  const negativeAnswers = candidate.retrieval.reads.filter(item =>
    cases.some(testCase => testCase.id === item.id && testCase.style)
  );
  const temporalAnswers = candidate.retrieval.reads.filter(item =>
    cases.some(testCase => testCase.id === item.id && testCase.temporal)
  );
  const supportedAnswers = candidate.retrieval.reads.filter(item =>
    cases.some(testCase => testCase.id === item.id && !testCase.temporal)
  );
  const gates = {
    baselineCannotRetrieveEitherModalDenial:
      negativeAnswers.length === 2 &&
      baseline.retrieval.reads.filter(item =>
        cases.some(testCase => testCase.id === item.id && testCase.style)
      ).every(item => !normalize(item.directAnswer).includes("stored denial")),
    candidateStoresBothModalDenials:
      candidate.negativeCases.length === 2 &&
      candidate.negativeCases.every(item =>
        item.subjectMatches && item.verbMatches && item.objectMatches &&
        item.locatorMatches && item.polarityMarkedNegative &&
        item.explicitNegativeEdgeExists && !item.wronglyStoredPositiveEdgeExists
      ),
    candidateRetrievesBothModalDenialsAfterReload:
      negativeAnswers.length === 2 &&
      negativeAnswers.every(item => normalize(item.directAnswer).includes("stored denial")),
    candidatePreservesUnitScopeForBothModalDenials:
      normalize(negativeAnswers[0]?.directAnswer).includes("pressure in kilopascals") &&
      normalize(negativeAnswers[1]?.directAnswer).includes("voltage in volts"),
    candidateKeepsPositiveControl:
      candidate.positiveControl.result?.stored === true &&
      candidate.positiveControl.result?.polarity === "positive" &&
      candidate.positiveControl.positiveEdgeExists &&
      normalize(candidate.retrieval.reads.find(item => item.id === "positive-control")?.reply)
        .includes("stored assertion"),
    baselineMisrepresentsPastDenialsAsCurrentFacts:
      baseline.temporalCases.length === 4 &&
      baseline.temporalCases.every(item =>
        item.storedResult?.stored === true &&
        item.storedResult?.polarity === "negative" &&
        item.negativeEdgeExists
      ),
    candidateRejectsPastDenialsInsteadOfCreatingTimelessFacts:
      candidate.temporalCases.length === 4 &&
      candidate.temporalCases.every(item =>
        item.storedResult === null &&
        !item.negativeEdgeExists &&
        !item.wronglyStoredPositiveEdgeExists
      ),
    candidateDoesNotRecallPastDenialsAsPresentFacts:
      temporalAnswers.length === 4 &&
      temporalAnswers.every(item =>
        !item.directAnswer && normalize(item.reply) === "general_fallback"
      ),
    candidateUsesMemoryForSupportedFactsOnly:
      supportedAnswers.every(item => {
        const testCase = cases.find(entry => entry.id === item.id);
        const expected = testCase.style ? "stored denial" : "stored assertion";
        return normalize(item.directAnswer).includes(expected);
      }) &&
      candidate.reasoningCallsForRetrieval === temporalAnswers.length &&
      candidate.allRelevantNodesFlushed,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B comparing the exact main commit immediately before modal-negation support with the candidate. It submits two present modal denials (cannot measure and can't measure), four past-tense denials (did not/didn't measure; was not/wasn't connected), and a positive control through real AgentCore.handleUser(). It captures typed graph state and structured-ingestion results, persists nodes through production PersistenceManager, reloads IndexedDB, and queries through normal chat. Present-tense denials must be stored and recalled with unit scope; past-tense denials must not be rewritten into timeless current facts; the positive control must remain working.",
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
  console.error("[modal-negative-facts-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
