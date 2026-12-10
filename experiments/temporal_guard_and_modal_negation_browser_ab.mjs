import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4383";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4384";
const reportPath = process.env.TEMPORAL_REPORT ||
  "artifacts/fact-state/temporal-guard-modal-negation-browser-ab.json";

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

  const beforeReload = await page.evaluate(async () => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const readSubjectEdges = subj => {
      const node = Array.from(agent.graph.nodes.values()).find(n => norm(n.lbl) === subj);
      const edges = [];
      if (node) {
        for (let i = 0; i < (node.oIds || []).length; i++) {
          const t = agent.graph.nodes.get(node.oIds[i]);
          edges.push({
            relation: norm(node.oRels?.[i]),
            target: norm(t?.lbl || node.oNames?.[i])
          });
        }
      }
      return { found: Boolean(node), edges };
    };

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "ACKNOWLEDGED" });
    try {
      // 1. Historical affirmative and historical denial
      await agent.handleUser("The zephyrite gauge measured pressure in kilopascals.");
      await agent.handleUser("The zephyrite sensor did not measure voltage in volts.");
      const dialogueHistoryHasPastAffirmative = agent.dialogue.history.some(t =>
        t.role === "USER" && norm(t.text).includes("zephyrite gauge measured pressure")
      );
      const dialogueHistoryHasPastDenial = agent.dialogue.history.some(t =>
        t.role === "USER" && norm(t.text).includes("zephyrite sensor did not measure")
      );

      // 2. Present baseline fact + historical bypass attempts
      await agent.handleUser("The basalt gauge measures pressure in kilopascals.");
      const corrReply = await agent.handleUser("Correction: The basalt gauge measured voltage in volts.");
      const retractReply = await agent.handleUser("Retract: The basalt gauge measured pressure in kilopascals.");

      // 3. Present-tense cannot / can't assertions, correction, and retraction
      await agent.handleUser("The obsidian sensor cannot measure salinity in psu.");
      await agent.handleUser("The obsidian relay can't transmit signals in megahertz.");
      const modalCannotDirect = agent.knowledge.answerQuestionFromMemory("Can obsidian sensor measure salinity?");
      const modalCantDirect = agent.knowledge.answerQuestionFromMemory("What does obsidian relay transmit?");

      // Correct obsidian sensor from cannot -> positive, then retract obsidian relay can't -> absent
      const modalCorrectReply = await agent.handleUser("Correction: The obsidian sensor measures salinity in psu.");
      const modalRetractReply = await agent.handleUser("Retract: The obsidian relay can't transmit signals in megahertz.");

      // Cross-turn pronoun with can't
      await agent.handleUser("The quartz meter measures current in amperes.");
      await agent.handleUser("It can't measure inductance in henries.");
      const crossTurnCantDirect = agent.knowledge.answerQuestionFromMemory("Does quartz meter measure inductance?");

      const graph = agent.graph;
      const requiredSubjects = ["basalt gauge", "obsidian sensor", "obsidian relay", "quartz meter"];
      const requiredIds = new Set();
      for (const s of requiredSubjects) {
        const node = Array.from(graph.nodes.values()).find(n => norm(n.lbl) === s);
        if (!node) continue;
        requiredIds.add(node.id);
        for (const id of node.oIds || []) requiredIds.add(id);
      }
      const dirtySet = graph.persistenceDirtySet || graph.dirtySet;
      const deferredDirtyIds = dirtySet ? Array.from(dirtySet).filter(id => !requiredIds.has(id)) : [];
      if (dirtySet && requiredIds.size) {
        dirtySet.clear();
        for (const id of requiredIds) dirtySet.add(id);
        await agent.persistence.saveDirty();
        for (const id of deferredDirtyIds) dirtySet.add(id);
      }
      const unsavedRequiredIds = dirtySet ? Array.from(requiredIds).filter(id => dirtySet.has(id)) : [];

      return {
        dialogueHistoryHasPastAffirmative,
        dialogueHistoryHasPastDenial,
        zephyriteGaugeEdges: readSubjectEdges("zephyrite gauge").edges,
        zephyriteSensorEdges: readSubjectEdges("zephyrite sensor").edges,
        basaltGaugeEdges: readSubjectEdges("basalt gauge").edges,
        obsidianSensorEdges: readSubjectEdges("obsidian sensor").edges,
        obsidianRelayEdges: readSubjectEdges("obsidian relay").edges,
        quartzMeterEdges: readSubjectEdges("quartz meter").edges,
        corrReply: String(corrReply || ""),
        retractReply: String(retractReply || ""),
        modalCannotDirect: modalCannotDirect?.text || null,
        modalCantDirect: modalCantDirect?.text || null,
        modalCorrectReply: String(modalCorrectReply || ""),
        modalRetractReply: String(modalRetractReply || ""),
        crossTurnCantDirect: crossTurnCantDirect?.text || null,
        allRelevantNodesFlushed: requiredIds.size > 0 && unsavedRequiredIds.length === 0
      };
    } finally {
      agent.reasoning.process = originalProcess;
    }
  });

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const afterReload = await page.evaluate(async () => {
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    let reasoningCalls = 0;
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => {
      reasoningCalls++;
      return { text: "GENERAL_FALLBACK" };
    };

    try {
      const basaltReply = await agent.handleUser("What does basalt gauge measure?");
      const obsidianSensorReply = await agent.handleUser("Does obsidian sensor measure salinity?");
      const obsidianRelayReply = await agent.handleUser("What does obsidian relay transmit?");
      const quartzConflictReply = await agent.handleUser("What does quartz meter measure?");
      return {
        basaltReply: String(basaltReply || ""),
        obsidianSensorReply: String(obsidianSensorReply || ""),
        obsidianRelayReply: String(obsidianRelayReply || ""),
        quartzConflictReply: String(quartzConflictReply || ""),
        reasoningCalls
      };
    } finally {
      agent.reasoning.process = originalProcess;
    }
  });

  await page.close();
  return { build, beforeReload, afterReload, pageErrors };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = await probeBuild(browser, "pre-temporal-guard", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);

  const b = baseline.beforeReload;
  const c = candidate.beforeReload;
  const cr = candidate.afterReload;

  const gates = {
    baselineLeakedHistoricalPastEdge:
      b.zephyriteGaugeEdges.some(e => e.relation === "measured" && e.target === "pressure") &&
      b.zephyriteSensorEdges.some(e => e.relation === "not_do_measures"),
    baselineDroppedCannotFact:
      b.modalCannotDirect === null &&
      b.modalCantDirect === null,
    candidateKeepsHistoricalTurnsInDialogue:
      c.dialogueHistoryHasPastAffirmative && c.dialogueHistoryHasPastDenial,
    candidateRejectsHistoricalPastAffirmationAndDenialEdges:
      !c.zephyriteGaugeEdges.some(e => e.relation === "measured") &&
      !c.zephyriteSensorEdges.some(e => e.relation === "not_do_measures"),
    candidateBlocksHistoricalCorrectionAndRetractionBypass:
      c.basaltGaugeEdges.some(e => e.relation === "measures" && e.target === "pressure") &&
      !c.basaltGaugeEdges.some(e => e.relation === "measured") &&
      normalize(cr.basaltReply).includes("pressure in kilopascals"),
    candidateStoresAndRecallsCannotAndCantFacts:
      normalize(c.modalCannotDirect).includes("no — stored denial: obsidian sensor cannot measure salinity in psu.") &&
      normalize(c.modalCantDirect).includes("stored denial: obsidian relay cannot transmit signals in megahertz."),
    candidateSupportsModalCorrectionAndRetractionAcrossReload:
      normalize(c.modalCorrectReply).includes("updated stored assertion: obsidian sensor measures salinity in psu.") &&
      normalize(c.modalRetractReply).includes("retracted stored assertion: obsidian relay cannot transmit signals in megahertz.") &&
      normalize(cr.obsidianSensorReply).includes("yes — stored assertion: obsidian sensor measures salinity in psu.") &&
      !normalize(cr.obsidianRelayReply).includes("stored denial") &&
      !normalize(cr.obsidianRelayReply).includes("signals"),
    candidateHandlesCrossTurnCantPolarityConflictAcrossReload:
      normalize(c.crossTurnCantDirect).includes("no — stored denial: quartz meter cannot measure inductance in henries.") &&
      normalize(cr.quartzConflictReply).includes("conflicting positive and negative") &&
      c.allRelevantNodesFlushed,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ gates, promotionEligible: report.promotionEligible, report: reportPath }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[temporal-guard-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
