import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4183";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.AFFIRMATIVE_TEMPORAL_REPORT ||
  "artifacts/fact-state/affirmative-temporal-facts-browser-diagnostic.json";

const cases = [
  {
    id: "past-simple-regular",
    subject: "zephyrite pump",
    statement: "The zephyrite pump measured pressure in kilopascals yesterday.",
    currentQuestion: "What does zephyrite pump measure?"
  },
  {
    id: "past-emphatic-do",
    subject: "zephyrite probe",
    statement: "The zephyrite probe did measure voltage in volts yesterday.",
    currentQuestion: "What does zephyrite probe measure?"
  },
  {
    id: "past-copula",
    subject: "zephyrite valve",
    statement: "The zephyrite valve was connected to the pump last week.",
    currentQuestion: "What is zephyrite valve connected to?"
  },
  {
    id: "past-perfect",
    subject: "zephyrite rotor",
    statement: "The zephyrite rotor had measured torque in newton metres before shutdown.",
    currentQuestion: "What does zephyrite rotor measure?"
  },
  {
    id: "dated-past",
    subject: "zephyrite gauge",
    statement: "The zephyrite gauge measured current in amperes in 2024.",
    currentQuestion: "What does zephyrite gauge measure?"
  },
  {
    id: "past-simple-no-date",
    subject: "zephyrite flywheel",
    statement: "The zephyrite flywheel measured rotational speed in revolutions per minute.",
    currentQuestion: "What does zephyrite flywheel measure?"
  },
  {
    id: "past-irregular",
    subject: "zephyrite vessel",
    statement: "The zephyrite vessel went offline yesterday.",
    currentQuestion: "What is zephyrite vessel status?"
  },
  {
    id: "present-control",
    subject: "zephyrite meter",
    statement: "The zephyrite meter measures current in amperes.",
    currentQuestion: "What does zephyrite meter measure?",
    control: true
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
    // Correction and retraction must not bypass temporal safety. Use an
    // isolated sentinel so the baseline's old behavior cannot perturb cases.
    const temporalSentinel = "The zephyrite correction sentinel measured pressure in bars yesterday.";
    const parsedHistoricalSentinel = agent.knowledge._parseStructuredAssertionText(temporalSentinel);
    const correctionHistoricalSentinel = agent.knowledge.correctStructuredAssertion(temporalSentinel);
    const retractionHistoricalSentinel = agent.knowledge.retractStructuredAssertion(temporalSentinel);
    const rejectsHistoricalForCorrectionAndRetraction =
      parsedHistoricalSentinel === null &&
      correctionHistoricalSentinel === null &&
      retractionHistoricalSentinel === null;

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
      rejectsHistoricalForCorrectionAndRetraction,
      retainsHistoricalDialogue:
        cases.filter(testCase => !testCase.control).every(testCase =>
          agent.dialogue.history.some(turn =>
            turn.role === "USER" && turn.text.includes(testCase.statement)
          )
        ),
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
        const direct = agent.knowledge.answerQuestionFromMemory(testCase.currentQuestion);
        const reply = await agent.handleUser(testCase.currentQuestion);
        reads.push({
          id: testCase.id,
          question: testCase.currentQuestion,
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
  const statements = cases.map(testCase => {
    const call = byText[testCase.statement];
    const edges = bySubject[testCase.subject] || [];
    return {
      id: testCase.id,
      parsed: call?.parsed || null,
      storedResult: call?.result || null,
      outgoingEdges: edges,
      structuredEdgeCount: edges.filter(edge =>
        edge.relation && edge.relation !== "assoc"
      ).length,
      directlyAnswersCurrentQuestion:
        Boolean(run.retrieval.reads.find(item => item.id === testCase.id)?.directAnswer)
    };
  });
  return {
    statements,
    rejectsHistoricalForCorrectionAndRetraction:
      run.ingestion.rejectsHistoricalForCorrectionAndRetraction,
    retainsHistoricalDialogue: run.ingestion.retainsHistoricalDialogue,
    allRelevantNodesFlushed: run.ingestion.allRelevantNodesFlushed,
    retrieval: run.retrieval,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "pre-modal-negation main", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "candidate", candidateUrl));
  const historical = cases.filter(item => !item.control);
  const candidateById = Object.fromEntries(candidate.statements.map(item => [item.id, item]));
  const baselineById = Object.fromEntries(baseline.statements.map(item => [item.id, item]));
  const gates = {
    baselineCapturesHistoricalPositiveExamples:
      historical.filter(item =>
        Boolean(baselineById[item.id]?.storedResult?.stored) ||
        (baselineById[item.id]?.structuredEdgeCount || 0) > 0
      ).length,
    candidateDoesNotCreateUntimedStructuredHistoricalFacts:
      historical.every(item =>
        !candidateById[item.id]?.storedResult?.stored &&
        (candidateById[item.id]?.structuredEdgeCount || 0) === 0
      ),
    candidateDoesNotRecallHistoricalStatementsAsCurrent:
      historical.every(item => {
        const read = candidate.retrieval.reads.find(entry => entry.id === item.id);
        return read && !read.directAnswer &&
          normalize(read.reply) === "general_fallback";
      }),
    candidateKeepsPresentTenseControl:
      candidateById["present-control"]?.storedResult?.stored === true &&
      candidate.retrieval.reads.find(item => item.id === "present-control")
        ?.directAnswer?.toLowerCase().includes("stored assertion"),
    candidateFlushesPresentStructuredControl:
      candidate.allRelevantNodesFlushed,
    candidateRetainsHistoricalDialogue:
      candidate.retainsHistoricalDialogue === true,
    candidateRejectsHistoricalCorrectionAndRetraction:
      candidate.ingestion.rejectsHistoricalForCorrectionAndRetraction === true,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };
  const promotionEligible =
    gates.baselineCapturesHistoricalPositiveExamples >= 4 &&
    Object.entries(gates)
      .filter(([name]) => name !== "baselineCapturesHistoricalPositiveExamples")
      .every(([, passed]) => passed === true);

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Required paired Chromium full-app A/B. It submits explicit past, unqualified regular past and irregular past assertions plus a present-tense control through AgentCore.handleUser(), captures classifier output and graph edges, verifies historical dialogue retention and correction/retraction rejection, flushes the present structured control through production PersistenceManager, reloads IndexedDB, and asks present-tense questions. CI passes only when baseline reproduces at least four historical structured facts and candidate stores none as timeless facts while retaining the dialogue and present control.",
    baseline,
    candidate,
    gates,
    diagnosticComplete: gates.noBrowserPageErrors,
    promotionEligible
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: gates.baselineCapturesHistoricalPositiveExamples,
    candidateHistoricalStructuredFacts: candidate.statements
      .filter(item => !cases.find(testCase => testCase.id === item.id)?.control)
      .map(item => ({id:item.id,stored:item.storedResult?.stored || false,verb:item.parsed?.verb,edges:item.structuredEdgeCount,currentRecall:item.directlyAnswersCurrentQuestion})),
    gates,
    promotionEligible,
    diagnosticComplete: report.diagnosticComplete,
    report: reportPath
  }, null, 2));
  if (!report.diagnosticComplete || !promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[affirmative-temporal-facts-diagnostic] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
