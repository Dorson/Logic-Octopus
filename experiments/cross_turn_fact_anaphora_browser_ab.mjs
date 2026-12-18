import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const reportPath = process.env.SYNERGY_AB_REPORT ||
  "artifacts/dialogue-memory-synergy/cross-turn-fact-anaphora-browser-ab.json";

const assertionTurns = [
  "The obsidian anemometer measures airflow in knots.",
  "It also records humidity in percent.",
  "Correction: it measures airflow in meters per second.",
  "It does not transmit telemetry in bauds.",
  "Retract: it records humidity in percent."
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

  const phase1 = await page.evaluate(async ({ turns }) => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const agent = window.Octopus;
    if (!agent) throw new Error("window.Octopus not exposed.");
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "Acknowledged." });
    const turnReplies = [];
    try {
      for (const turn of turns) {
        const reply = await agent.handleUser(turn);
        turnReplies.push({ turn, reply: String(reply || "") });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }

    const graph = agent.graph;
    const subjectNode = Array.from(graph.nodes.values()).find(
      node => norm(node.lbl) === "obsidian anemometer"
    );
    const readEdges = node => {
      const edges = {};
      if (!node) return edges;
      for (let i = 0; i < (node.oIds || []).length; i++) {
        const rel = norm(node.oRels?.[i]);
        if (!rel) continue;
        const target = graph.nodes.get(node.oIds[i]);
        edges[rel] = norm(target?.lbl || node.oNames?.[i]);
      }
      return edges;
    };
    const edgesBeforeReload = readEdges(subjectNode);

    const literalItNode = Array.from(graph.nodes.values()).find(
      node => norm(node.lbl) === "it" && (node.oRels || []).some(r => /^(?:measures|records|not_)/i.test(String(r)))
    );

    const requiredIds = subjectNode ? [subjectNode.id, ...(subjectNode.oIds || [])] : [];
    const dirtySet = graph.persistenceDirtySet || graph.dirtySet;
    const reqSet = new Set(requiredIds);
    const deferred = dirtySet ? Array.from(dirtySet).filter(id => !reqSet.has(id)) : [];
    if (dirtySet && requiredIds.length > 0) {
      dirtySet.clear();
      for (const id of requiredIds) dirtySet.add(id);
      await agent.persistence.saveDirty();
      for (const id of deferred) dirtySet.add(id);
    }

    return {
      turnReplies,
      edgesBeforeReload,
      hasLiteralItFactNode: Boolean(literalItNode),
      flushedIds: requiredIds.length
    };
  }, { turns: assertionTurns });

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const phase2 = await page.evaluate(async () => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const graph = agent.graph;
    const subjectNode = Array.from(graph.nodes.values()).find(
      node => norm(node.lbl) === "obsidian anemometer"
    );
    const edgesAfterReload = {};
    if (subjectNode) {
      for (let i = 0; i < (subjectNode.oIds || []).length; i++) {
        const rel = norm(subjectNode.oRels?.[i]);
        if (!rel) continue;
        const target = graph.nodes.get(subjectNode.oIds[i]);
        edgesAfterReload[rel] = norm(target?.lbl || subjectNode.oNames?.[i]);
      }
    }

    let reasoningCalls = 0;
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async (...args) => {
      reasoningCalls++;
      return originalProcess(...args);
    };

    const probeQueries = [
      "What does obsidian anemometer measure?",
      "Where does it measure airflow?",
      "Does it transmit telemetry?",
      "What measures airflow?",
      "What does obsidian anemometer record?",
      "Is consciousness emergent?"
    ];
    const queryResults = [];
    try {
      for (const q of probeQueries) {
        const beforeCalls = reasoningCalls;
        const reply = await agent.handleUser(q);
        queryResults.push({
          question: q,
          reply: String(reply || ""),
          usedGeneralReasoner: reasoningCalls > beforeCalls
        });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }

    // Deictic dispatch test on ReasoningEngine
    agent.dialogue.slots.clear();
    agent.dialogue.slotBeliefs.clear();
    const gm = agent.metaprocess?.goalManager;
    const origGetGoal = gm?.getCurrentGoal?.bind(gm);
    if (gm) {
      gm.getCurrentGoal = () => ({ desc: "stabilize harmonic manifold", priority: 1.0 });
    }
    const observedInputs = [];
    const origObserve = agent.reasoning.activeInference.observe.bind(agent.reasoning.activeInference);
    agent.reasoning.activeInference.observe = (txt, ...rest) => {
      observedInputs.push(String(txt || ""));
      return origObserve(txt, ...rest);
    };
    const origHandleNL = agent.reasoning._handleNaturalLanguageQuery.bind(agent.reasoning);
    const origLocal = agent.reasoning.contextManager._local.bind(agent.reasoning.contextManager);
    agent.reasoning._handleNaturalLanguageQuery = async () => null;
    agent.reasoning.contextManager._local = async (prompt) => ({ text: `Executed: ${prompt}`, src: "DEICTIC_AB" });

    let deicticDoIt = { ok: false, observed: "", reply: "", error: "" };
    let deicticFixIt = { ok: false, observed: "", reply: "", error: "" };
    try {
      try {
        const idx = observedInputs.length;
        const res = await agent.reasoning._processInternal("do it");
        deicticDoIt = { ok: true, observed: observedInputs[idx] || "", reply: String(res?.text || ""), error: "" };
      } catch (err) {
        deicticDoIt = { ok: false, observed: "", reply: "", error: String(err?.message || err) };
      }
      try {
        const idx = observedInputs.length;
        const res = await agent.reasoning._processInternal("fix it");
        deicticFixIt = { ok: true, observed: observedInputs[idx] || "", reply: String(res?.text || ""), error: "" };
      } catch (err) {
        deicticFixIt = { ok: false, observed: "", reply: "", error: String(err?.message || err) };
      }
    } finally {
      agent.reasoning.activeInference.observe = origObserve;
      agent.reasoning._handleNaturalLanguageQuery = origHandleNL;
      agent.reasoning.contextManager._local = origLocal;
      if (gm && origGetGoal) gm.getCurrentGoal = origGetGoal;
    }

    return {
      edgesAfterReload,
      queryResults,
      deicticDoIt,
      deicticFixIt
    };
  });

  await page.close();
  return { build, phase1, phase2, pageErrors };
}

function summarize(run) {
  const qr = run.phase2.queryResults;
  const byQ = q => qr.find(item => item.question === q) || {};
  const qMeasure = byQ("What does obsidian anemometer measure?");
  const qWhereIt = byQ("Where does it measure airflow?");
  const qVerifyDenial = byQ("Does it transmit telemetry?");
  const qSubject = byQ("What measures airflow?");
  const qRetracted = byQ("What does obsidian anemometer record?");
  const qPhilosophy = byQ("Is consciousness emergent?");

  const edges = run.phase2.edgesAfterReload || {};
  const structuredStatePersisted =
    edges.measures === "airflow" &&
    edges["measures_in:airflow"] === "fact_locator:airflow|meters per second" &&
    edges.not_do_transmits === "fact_negation:do:transmits:telemetry|bauds" &&
    !edges.records &&
    !edges["records_in:humidity"];

  return {
    edgesBeforeReload: run.phase1.edgesBeforeReload,
    edgesAfterReload: edges,
    hasLiteralItFactNode: run.phase1.hasLiteralItFactNode,
    structuredStatePersisted,
    measureUpdatedPass: normalize(qMeasure.reply).includes("meters per second") && !normalize(qMeasure.reply).includes("knots") && !qMeasure.usedGeneralReasoner,
    crossTurnPronounLocativePass: normalize(qWhereIt.reply).includes("meters per second") && !qWhereIt.usedGeneralReasoner,
    crossTurnPronounDenialPass: normalize(qVerifyDenial.reply).includes("no — stored denial") && normalize(qVerifyDenial.reply).includes("telemetry") && !qVerifyDenial.usedGeneralReasoner,
    inverseSubjectRecallPass: normalize(qSubject.reply).includes("obsidian anemometer") && !qSubject.usedGeneralReasoner,
    retractedRecordCleared: qRetracted.usedGeneralReasoner === true && !normalize(qRetracted.reply).includes("stored assertion"),
    philosophicalFallbackPass: qPhilosophy.usedGeneralReasoner === true && !normalize(qPhilosophy.reply).includes("stored"),
    deicticDoIt: run.phase2.deicticDoIt,
    deicticFixIt: run.phase2.deicticFixIt,
    pageErrors: run.pageErrors,
    queryResults: qr
  };
}

import fs from "node:fs";

const defaultExec = chromium.executablePath();
const fallbackExec = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
const executablePath = fs.existsSync(defaultExec)
  ? defaultExec
  : (fs.existsSync(fallbackExec) ? fallbackExec : undefined);

const browser = await chromium.launch({
  headless: true,
  executablePath,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
});
try {
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);
  const baselineSummary = summarize(baseline);
  const candidateSummary = summarize(candidate);

  const gates = {
    baselineFailsCrossTurnPronounFacts:
      !baselineSummary.structuredStatePersisted ||
      !baselineSummary.crossTurnPronounLocativePass ||
      !baselineSummary.crossTurnPronounDenialPass ||
      !baselineSummary.inverseSubjectRecallPass,
    baselineDeicticDispatchRunsAfterLegacySyntaxCompatibility:
      baselineSummary.deicticDoIt.ok &&
      baselineSummary.deicticDoIt.observed.includes("stabilize harmonic manifold"),
    candidatePersistsCrossTurnPronounFacts:
      candidateSummary.structuredStatePersisted &&
      !candidateSummary.hasLiteralItFactNode &&
      candidateSummary.measureUpdatedPass &&
      candidateSummary.crossTurnPronounLocativePass &&
      candidateSummary.crossTurnPronounDenialPass &&
      candidateSummary.inverseSubjectRecallPass &&
      candidateSummary.retractedRecordCleared &&
      candidateSummary.philosophicalFallbackPass,
    candidateResolvesDeicticWithoutError:
      candidateSummary.deicticDoIt.ok &&
      candidateSummary.deicticDoIt.observed.includes("stabilize harmonic manifold") &&
      candidateSummary.deicticFixIt.ok &&
      candidateSummary.deicticFixIt.observed.includes("Resolve issues and fix: stabilize harmonic manifold"),
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium A/B verifying cross-turn anaphora resolution before structured memory routing (pronoun assertions, scoped negation, correction, retraction, IndexedDB reload persistence, inverse SUBJECT lookup, grounded verification) and deictic ReasoningEngine dispatch. The pinned historical baseline receives a one-token const-to-let compatibility repair so Vite/esbuild can load it; therefore this test does not assert the pre-shim constant-assignment crash. It asserts the baseline cross-turn memory gap and verifies that deictic dispatch remains executable after the syntax-only compatibility repair.",
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: {
      structuredStatePersisted: baselineSummary.structuredStatePersisted,
      measureUpdatedPass: baselineSummary.measureUpdatedPass,
      crossTurnPronounLocativePass: baselineSummary.crossTurnPronounLocativePass,
      crossTurnPronounDenialPass: baselineSummary.crossTurnPronounDenialPass,
      inverseSubjectRecallPass: baselineSummary.inverseSubjectRecallPass,
      deicticDoIt: baselineSummary.deicticDoIt
    },
    candidate: {
      structuredStatePersisted: candidateSummary.structuredStatePersisted,
      measureUpdatedPass: candidateSummary.measureUpdatedPass,
      crossTurnPronounLocativePass: candidateSummary.crossTurnPronounLocativePass,
      crossTurnPronounDenialPass: candidateSummary.crossTurnPronounDenialPass,
      inverseSubjectRecallPass: candidateSummary.inverseSubjectRecallPass,
      retractedRecordCleared: candidateSummary.retractedRecordCleared,
      philosophicalFallbackPass: candidateSummary.philosophicalFallbackPass,
      deicticDoIt: candidateSummary.deicticDoIt,
      deicticFixIt: candidateSummary.deicticFixIt
    },
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[cross-turn-anaphora-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
