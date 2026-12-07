import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4183";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.MODAL_STATE_REPORT ||
  "artifacts/fact-state/modal-negative-state-transitions-browser-ab.json";

const cases = [
  {
    id: "can-retraction",
    subject: "zephyrite actuator",
    statement: "The zephyrite actuator cannot measure resistance in ohms.",
    action: "Retract: The zephyrite actuator cannot measure resistance in ohms.",
    question: "What does zephyrite actuator measure?",
    negativeTarget: "fact_negation:can:measures:resistance|ohms",
    object: "resistance",
    locator: "ohms",
    transition: "retract"
  },
  {
    id: "can-correction",
    subject: "zephyrite transducer",
    statement: "The zephyrite transducer can't measure temperature in kelvin.",
    action: "Correction: The zephyrite transducer measures temperature in kelvin.",
    correctedStatement: "The zephyrite transducer measures temperature in kelvin.",
    question: "What does zephyrite transducer measure?",
    negativeTarget: "fact_negation:can:measures:temperature|kelvin",
    object: "temperature",
    locator: "kelvin",
    transition: "correct"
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

    const graph = agent.graph;
    const originalIngest = agent.knowledge.ingestStructuredAssertion.bind(agent.knowledge);
    const ingestCalls = [];
    agent.knowledge.ingestStructuredAssertion = (text, ...args) => {
      const result = originalIngest(text, ...args);
      ingestCalls.push({ text, result });
      return result;
    };

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "ACKNOWLEDGED" });

    const snapshot = subject => {
      const node = Array.from(graph.nodes.values()).find(item => norm(item.lbl) === subject);
      const edges = [];
      if (node) {
        for (let index = 0; index < (node.oIds || []).length; index++) {
          const target = graph.nodes.get(node.oIds[index]);
          edges.push({
            relation: norm(node.oRels?.[index]),
            target: norm(target?.lbl || node.oNames?.[index])
          });
        }
      }
      return { found: Boolean(node), edges };
    };

    const transitions = [];
    try {
      for (const testCase of cases) {
        await agent.handleUser(testCase.statement);
        const before = snapshot(testCase.subject);
        const actionReply = await agent.handleUser(testCase.action);
        const after = snapshot(testCase.subject);
        transitions.push({
          id: testCase.id,
          subject: testCase.subject,
          before,
          after,
          actionReply: String(actionReply || ""),
          initialResult: ingestCalls.find(call => call.text === testCase.statement)?.result || null,
          correctedResult: testCase.correctedStatement
            ? (ingestCalls.find(call => call.text === testCase.correctedStatement)?.result || null)
            : null
        });
      }
    } finally {
      agent.reasoning.process = originalProcess;
      agent.knowledge.ingestStructuredAssertion = originalIngest;
    }

    const requiredIds = new Set();
    for (const transition of transitions) {
      const node = Array.from(graph.nodes.values()).find(item => norm(item.lbl) === transition.subject);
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
      transitions,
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
  const byId = Object.fromEntries(run.ingestion.transitions.map(item => [item.id, item]));
  const retracted = byId["can-retraction"];
  const corrected = byId["can-correction"];
  const hasEdge = (snapshot, relation, target) =>
    snapshot.edges.some(edge => edge.relation === relation && edge.target === target);
  return {
    retraction: retracted ? {
      initialResult: retracted.initialResult,
      negativeBefore: hasEdge(retracted.before, "not_can_measures", "fact_negation:can:measures:resistance|ohms"),
      negativeAfter: hasEdge(retracted.after, "not_can_measures", "fact_negation:can:measures:resistance|ohms"),
      positiveAfter: hasEdge(retracted.after, "measures", "resistance"),
      actionReply: retracted.actionReply
    } : null,
    correction: corrected ? {
      initialResult: corrected.initialResult,
      correctedResult: corrected.correctedResult,
      negativeBefore: hasEdge(corrected.before, "not_can_measures", "fact_negation:can:measures:temperature|kelvin"),
      negativeAfter: hasEdge(corrected.after, "not_can_measures", "fact_negation:can:measures:temperature|kelvin"),
      positiveAfter: hasEdge(corrected.after, "measures", "temperature"),
      locatorAfter: hasEdge(corrected.after, "measures_in:temperature", "fact_locator:temperature|kelvin"),
      actionReply: corrected.actionReply
    } : null,
    allRelevantNodesFlushed: run.ingestion.allRelevantNodesFlushed,
    retrieval: run.retrieval,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "pre-modal-negation main", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "candidate", candidateUrl));
  const retractedRead = candidate.retrieval.reads.find(item => item.id === "can-retraction");
  const correctedRead = candidate.retrieval.reads.find(item => item.id === "can-correction");
  const gates = {
    baselineCannotStoreCanDenials:
      Boolean(baseline.retraction && baseline.correction) &&
      !baseline.retraction.negativeBefore && !baseline.correction.negativeBefore,
    candidateStoresBothCanDenialsBeforeTransition:
      candidate.retraction?.initialResult?.stored === true &&
      candidate.retraction.initialResult?.polarity === "negative" &&
      candidate.retraction.negativeBefore &&
      candidate.correction?.initialResult?.stored === true &&
      candidate.correction.initialResult?.polarity === "negative" &&
      candidate.correction.negativeBefore,
    candidateRetractsCanDenial:
      candidate.retraction?.actionReply.toLowerCase().includes("retracted stored assertion") &&
      !candidate.retraction.negativeAfter &&
      !candidate.retraction.positiveAfter,
    candidateCorrectsCanDenialToPositive:
      candidate.correction?.actionReply.toLowerCase().includes("updated stored assertion") &&
      candidate.correction.correctedResult?.stored === true &&
      candidate.correction.correctedResult?.polarity === "positive" &&
      !candidate.correction.negativeAfter &&
      candidate.correction.positiveAfter &&
      candidate.correction.locatorAfter,
    candidatePersistsRetractionAfterReload:
      Boolean(retractedRead) &&
      !retractedRead.directAnswer &&
      normalize(retractedRead.reply) === "general_fallback",
    candidatePersistsCorrectionAfterReload:
      Boolean(correctedRead) &&
      normalize(correctedRead.directAnswer).includes("stored assertion") &&
      normalize(correctedRead.reply).includes("stored assertion"),
    candidateUsesMemoryOnlyForTheCorrectedFact:
      candidate.retrieval.reasoningCalls === 1 &&
      candidate.ingestion.allRelevantNodesFlushed,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B comparing the pinned pre-modal-negation main build with the candidate. It stores two real cannot/can't negative assertions through AgentCore.handleUser(), then retracts one and corrects the other to a positive assertion. It inspects typed graph edges before and after each action, flushes relevant nodes through production PersistenceManager, reloads IndexedDB, and asks the original questions through normal chat. The candidate must retract the negative edge, replace the other negative edge with a positive fact and object-specific unit locator, and preserve both outcomes after reload.",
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
  console.error("[modal-negative-state-transitions-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
