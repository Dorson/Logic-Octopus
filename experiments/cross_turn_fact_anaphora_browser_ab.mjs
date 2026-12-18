import { chromium } from "playwright";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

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
const callTimeoutMs = Number(process.env.CROSS_TURN_CALL_TIMEOUT_MS) || 8000;
const phaseTimeoutMs = Number(process.env.CROSS_TURN_PHASE_TIMEOUT_MS) || 65000;
let activeBuild = "startup";
let activePhase = "browser launch";

function logPhase(build, phase) {
  activeBuild = build;
  activePhase = phase;
  console.log("[cross-turn-anaphora-ab] " + new Date().toISOString() + " " + build + ": " + phase);
}

function withHostDeadline(operation, label, timeoutMs = phaseTimeoutMs) {
  let timer;
  return Promise.race([
    Promise.resolve().then(operation),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label + " exceeded host-side deadline of " + timeoutMs + " ms.")), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function waitForAgent(page, build) {
  logPhase(build, "agent boot wait started");
  try {
    await withHostDeadline(
      () => page.waitForFunction(
        () => Boolean(window.Octopus && window.Octopus._booted),
        null,
        { timeout: 25000 }
      ),
      build + ": AgentCore boot",
      30000
    );
    logPhase(build, "agent boot completed");
  } catch (error) {
    let snapshot = null;
    try {
      snapshot = await withHostDeadline(() => page.evaluate(() => {
        const agent = window.Octopus;
        return {
          readyState: document.readyState,
          url: location.href,
          agentAvailable: Boolean(agent),
          booted: agent?._booted ?? null,
          generation: agent?.generation ?? null,
          bootPromiseAvailable: Boolean(agent?.bootPromise),
          terminalTail: Array.from(document.querySelectorAll("#terminal-log .t-msg"))
            .slice(-8).map(node => String(node.textContent || "").trim().slice(0, 180)),
          scriptSources: Array.from(document.scripts).map(node => node.src).filter(Boolean).slice(-10)
        };
      }), build + ": boot diagnostic snapshot", 3000);
    } catch (snapshotError) {
      snapshot = { unavailable: String(snapshotError?.message || snapshotError) };
    }
    console.error("[cross-turn-anaphora-ab] " + build + ": AgentCore boot failed: " + (error?.message || error) + "; snapshot=" + JSON.stringify(snapshot));
    throw error;
  }
}

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(12000);
  page.setDefaultNavigationTimeout(30000);
  const pageErrors = [];
  const resourceConsoleErrors = [];
  const resourceFailures = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() !== "error") return;
    const value = message.text();
    // Chromium reports HTTP resource failures as generic console errors too.
    // Keep that signal, but classify it separately from uncaught JS errors.
    if (/^Failed to load resource:/i.test(value)) resourceConsoleErrors.push(value);
    else pageErrors.push("console: " + value);
  });
  page.on("requestfailed", request => {
    pageErrors.push("requestfailed: " + request.method() + " " + request.url() + " :: " + (request.failure()?.errorText || "failed"));
  });
  page.on("response", response => {
    const request = response.request();
    if (response.status() < 400) return;
    let sameOrigin = false;
    try { sameOrigin = new URL(response.url()).origin === new URL(url).origin; } catch (_) {}
    if (!sameOrigin) return;
    resourceFailures.push({
      status: response.status(),
      resourceType: request.resourceType(),
      method: request.method(),
      url: response.url(),
    });
  });

  logPhase(build, "page.goto started");
  await withHostDeadline(
    () => page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 }),
    build + ": page.goto",
    35000
  );
  logPhase(build, "page.goto completed");
  await waitForAgent(page, build);

  logPhase(build, "assertion ingestion started");
  const phase1 = await withHostDeadline(() => page.evaluate(async ({ turns, callTimeoutMs }) => {
    const withTimeout = (promise, label) => Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(label + " exceeded " + callTimeoutMs + " ms")), callTimeoutMs))
    ]);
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
        const reply = await withTimeout(agent.handleUser(turn), "AgentCore.handleUser assertion: " + turn);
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
  }, { turns: assertionTurns, callTimeoutMs }),
  build + ": assertion ingestion phase",
  callTimeoutMs * assertionTurns.length + 10000);
  logPhase(build, "assertion ingestion completed");

  logPhase(build, "reload started");
  await withHostDeadline(
    () => page.reload({ waitUntil: "domcontentloaded", timeout: 30000 }),
    build + ": page.reload",
    35000
  );
  await waitForAgent(page, build);

  logPhase(build, "post-reload retrieval started");
  const phase2 = await withHostDeadline(() => page.evaluate(async ({ callTimeoutMs }) => {
    const withTimeout = (promise, label) => Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(label + " exceeded " + callTimeoutMs + " ms")), callTimeoutMs))
    ]);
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
        const reply = await withTimeout(agent.handleUser(q), "AgentCore.handleUser query: " + q);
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
        const res = await withTimeout(agent.reasoning._processInternal("do it"), "ReasoningEngine do-it dispatch");
        deicticDoIt = { ok: true, observed: observedInputs[idx] || "", reply: String(res?.text || ""), error: "" };
      } catch (err) {
        deicticDoIt = { ok: false, observed: "", reply: "", error: String(err?.message || err) };
      }
      try {
        const idx = observedInputs.length;
        const res = await withTimeout(agent.reasoning._processInternal("fix it"), "ReasoningEngine fix-it dispatch");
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
  }, { callTimeoutMs }),
  build + ": post-reload retrieval phase",
  phaseTimeoutMs);
  logPhase(build, "post-reload retrieval completed");

  await withHostDeadline(() => page.close(), build + ": page.close", 5000);
  return { build, phase1, phase2, pageErrors, resourceConsoleErrors, resourceFailures };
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
    resourceConsoleErrors: run.resourceConsoleErrors,
    resourceFailures: run.resourceFailures,
    queryResults: qr
  };
}


const defaultExec = chromium.executablePath();
const fallbackExec = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
const executablePath = existsSync(defaultExec)
  ? defaultExec
  : (existsSync(fallbackExec) ? fallbackExec : undefined);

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
    baselineCrashesOnDeicticDispatch:
      !baselineSummary.deicticDoIt.ok &&
      /assignment to constant variable/i.test(baselineSummary.deicticDoIt.error),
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
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0,
    noUnexpectedAppResourceFailures:
      [...baseline.resourceFailures, ...candidate.resourceFailures].every(failure => {
        let pathname = "";
        try { pathname = new URL(failure.url).pathname; } catch (_) {}
        // Missing optional page icons do not affect the application or test path.
        return failure.resourceType === "image" && /\/favicon(?:\.[a-z0-9]+)?$/i.test(pathname);
      })
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium A/B verifying cross-turn anaphora resolution before structured memory routing (pronoun assertions, scoped negation, correction, retraction, IndexedDB reload persistence, inverse SUBJECT lookup, grounded verification) and deictic ReasoningEngine dispatch.",
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };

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
  try {
    await fs.mkdir(path.dirname(reportPath), { recursive: true });
    await fs.writeFile(reportPath, JSON.stringify({
      status: "FAIL",
      generatedAt: new Date().toISOString(),
      activeBuild,
      activePhase,
      error: error?.stack || String(error),
    }, null, 2));
  } catch (reportError) {
    console.error("[cross-turn-anaphora-ab] failure report could not be written:", reportError);
  }
  process.exitCode = 1;
} finally {
  const closed = await withHostDeadline(() => browser.close(), "Chromium shutdown", 5000)
    .then(() => true, error => { console.error("[cross-turn-anaphora-ab] bounded shutdown:", error?.message || error); return false; });
  if (!closed) process.exit(process.exitCode ?? 1);
}
