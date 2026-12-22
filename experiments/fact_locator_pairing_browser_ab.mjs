import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4177";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.LOCATOR_PAIRING_REPORT ||
  "artifacts/fact-state/locator-pairing-browser-ab.json";

const facts = [
  "The zephyrite monitoring unit measures turbine speed in rpm.",
  "The zephyrite monitoring unit measures coolant flow rate in liters per minute.",
  "The zephyrite monitoring unit measures bearing direction in degrees.",
  "The zephyrite monitoring unit measures magnetic deviation in degrees.",
  "The zephyrite monitoring unit measures hydraulic pressure in kilopascals.",
  "The zephyrite monitoring unit measures hydraulic pressure in the engine room.",
  "The zephyrite speed probe measures turbine speed in rpm."
];

const questions = [
  {
    id: "turbine-speed-where",
    text: "Where does zephyrite monitoring unit measure turbine speed?",
    expected: "missing-physical-location",
    excluded: ["rpm", "engine room"]
  },
  {
    id: "coolant-flow-where",
    text: "Where does zephyrite monitoring unit measure coolant flow rate?",
    expected: "missing-physical-location",
    excluded: ["liters per minute", "engine room"]
  },
  {
    id: "bearing-direction-where",
    text: "Where does zephyrite monitoring unit measure bearing direction?",
    expected: "missing-physical-location",
    excluded: ["degrees", "engine room"]
  },
  {
    id: "magnetic-deviation-where",
    text: "Where does zephyrite monitoring unit measure magnetic deviation?",
    expected: "missing-physical-location",
    excluded: ["degrees", "engine room"]
  },
  {
    id: "hydraulic-pressure-where",
    text: "Where does zephyrite monitoring unit measure hydraulic pressure?",
    expected: "engine room",
    excluded: ["kilopascals"]
  },
  {
    id: "multi-object-conflict",
    text: "What does zephyrite monitoring unit measure?",
    expected: "conflict",
    excluded: []
  },
  {
    id: "unit-recall",
    text: "What does zephyrite speed probe measure?",
    expected: "rpm",
    excluded: []
  }
];

const normalize = value => String(value || "")
  .toLowerCase()
  .replace(/\s+/g, " ")
  .trim();

const monitorLabel = "zephyrite monitoring unit";
const probeLabel = "zephyrite speed probe";

const requiredTypedEdges = [
  ["measures_unit:turbine speed", "fact_locator:turbine speed|rpm"],
  ["measures_unit:coolant flow rate", "fact_locator:coolant flow rate|liters per minute"],
  ["measures_unit:bearing direction", "fact_locator:bearing direction|degrees"],
  ["measures_unit:magnetic deviation", "fact_locator:magnetic deviation|degrees"],
  ["measures_unit:hydraulic pressure", "fact_locator:hydraulic pressure|kilopascals"],
  ["measures_location:hydraulic pressure", "fact_locator:hydraulic pressure|engine room"]
];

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

  const stateBeforeReload = await page.evaluate(async ({ facts, subjectLabels }) => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "GENERAL_FALLBACK" });
    try {
      for (const fact of facts) await agent.handleUser(fact);
    } finally {
      agent.reasoning.process = originalProcess;
    }

    const graph = agent.graph;
    const findSubject = label => Array.from(graph.nodes.values()).find(
      node => norm(node.lbl) === label
    );
    const captureEdges = node => {
      if (!node) return [];
      return (node.oIds || []).map((id, index) => {
        const target = graph.nodes.get(id);
        return {
          relation: norm(node.oRels?.[index]),
          target: norm(target?.lbl || node.oNames?.[index])
        };
      });
    };
    const subjects = subjectLabels.map(label => ({ label, node: findSubject(label) }));
    const requiredIds = new Set();
    for (const { node } of subjects) {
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
      edgesBySubject: Object.fromEntries(
        subjects.map(({ label, node }) => [label, captureEdges(node)])
      ),
      relevantNodeCount: requiredIds.size,
      allRelevantNodesFlushed: requiredIds.size > 0 && unsavedRequiredIds.length === 0
    };
  }, { facts, subjectLabels: [monitorLabel, probeLabel] });

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForAgent(page);

  const afterReload = await page.evaluate(async ({ questions, subjectLabels }) => {
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const graph = agent.graph;
    const captureEdges = label => {
      const node = Array.from(graph.nodes.values()).find(
        item => norm(item.lbl) === label
      );
      if (!node) return [];
      return (node.oIds || []).map((id, index) => {
        const target = graph.nodes.get(id);
        return {
          relation: norm(node.oRels?.[index]),
          target: norm(target?.lbl || node.oNames?.[index])
        };
      });
    };
    const snapshot = () => {
      const goalManager = agent.metaprocess?.goalManager || agent.goalManager;
      return {
        edgesBySubject: Object.fromEntries(
          subjectLabels.map(label => [label, captureEdges(label)])
        ),
        activeGoals: Array.isArray(goalManager?.goals) ? goalManager.goals.length : null,
        actionExecutions: Number.isSafeInteger(agent?.actionStream?.totalActionsExecuted)
          ? agent.actionStream.totalActionsExecuted
          : null
      };
    };

    const beforeReads = snapshot();
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    let reasoningCalls = 0;
    agent.reasoning.process = async () => {
      reasoningCalls++;
      return { text: "GENERAL_FALLBACK" };
    };

    const reads = [];
    try {
      for (const question of questions) {
        const reply = await agent.handleUser(question.text);
        reads.push({ ...question, reply: String(reply || "") });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }
    const afterReads = snapshot();
    return {
      beforeReads,
      afterReads,
      reads,
      reasoningCalls,
      readOnly: JSON.stringify(beforeReads) === JSON.stringify(afterReads)
    };
  }, { questions, subjectLabels: [monitorLabel, probeLabel] });

  await page.close();
  return { build, stateBeforeReload, afterReload, pageErrors };
}

function getRead(run, id) {
  return run.afterReload.reads.find(read => read.id === id);
}

function hasEdge(edges, relation, target) {
  return edges.some(edge =>
    edge.relation === relation && edge.target === target
  );
}

function summarize(run) {
  const monitorEdges = run.afterReload.beforeReads.edgesBySubject[monitorLabel] || [];
  const probeEdges = run.afterReload.beforeReads.edgesBySubject[probeLabel] || [];
  return {
    monitorEdges,
    probeEdges,
    allRelevantNodesFlushed: run.stateBeforeReload.allRelevantNodesFlushed,
    reads: run.afterReload.reads,
    reasoningCalls: run.afterReload.reasoningCalls,
    readOnly: run.afterReload.readOnly,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "pre-typed-locator main", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "typed-locator candidate", candidateUrl));
  const baselineWhereReplies = baseline.reads.filter(read => read.id.endsWith("-where"));
  const baselineUsesLegacyLocator = baseline.monitorEdges.some(edge =>
    edge.relation === "measures_in"
  ) && !baseline.monitorEdges.some(edge =>
    edge.relation.startsWith("measures_unit:") ||
    edge.relation.startsWith("measures_location:")
  );
  const baselineReproducesLocatorCollision = baselineUsesLegacyLocator &&
    baselineWhereReplies.length === 5 &&
    baselineWhereReplies.every(read => normalize(read.reply).includes("conflicting"));

  const monitorEdges = candidate.monitorEdges;
  const candidatePersistsAllObjectScopedQualifiers = requiredTypedEdges.every(
    ([relation, target]) => hasEdge(monitorEdges, relation, target)
  );
  const candidateKeepsSharedDegreesObjectScoped =
    hasEdge(monitorEdges, "measures_unit:bearing direction", "fact_locator:bearing direction|degrees") &&
    hasEdge(monitorEdges, "measures_unit:magnetic deviation", "fact_locator:magnetic deviation|degrees");
  const noLocationQueries = [
    ["turbine-speed-where", "rpm"],
    ["coolant-flow-where", "liters per minute"],
    ["bearing-direction-where", "degrees"],
    ["magnetic-deviation-where", "degrees"]
  ].map(([id, unit]) => ({ read: getRead({ afterReload: { reads: candidate.reads } }, id), unit }));
  const candidateDoesNotLeakUnitsAsLocations = noLocationQueries.every(({ read, unit }) =>
    read &&
    /no physical location is recorded/i.test(read.reply) &&
    !normalize(read.reply).includes(unit)
  );
  const hydraulicWhere = getRead({ afterReload: { reads: candidate.reads } }, "hydraulic-pressure-where");
  const candidateReturnsOnlyThePhysicalLocation = Boolean(hydraulicWhere) &&
    normalize(hydraulicWhere.reply).includes("engine room") &&
    !normalize(hydraulicWhere.reply).includes("kilopascals");
  const unitRecall = getRead({ afterReload: { reads: candidate.reads } }, "unit-recall");
  const candidateRecallsUnitAfterReload = Boolean(unitRecall) &&
    normalize(unitRecall.reply).includes("turbine speed") &&
    normalize(unitRecall.reply).includes("rpm");
  const conflictRead = getRead({ afterReload: { reads: candidate.reads } }, "multi-object-conflict");
  const candidatePreservesMultiObjectAmbiguity = Boolean(conflictRead) &&
    normalize(conflictRead.reply).includes("conflicting") &&
    ["turbine speed", "coolant flow rate", "bearing direction", "magnetic deviation", "hydraulic pressure"]
      .every(value => normalize(conflictRead.reply).includes(value));

  const gates = {
    baselineReproducesLegacyLocatorCollision: baselineReproducesLocatorCollision,
    candidatePersistsAllObjectScopedQualifiers: candidatePersistsAllObjectScopedQualifiers,
    candidateKeepsSharedDegreesObjectScoped: candidateKeepsSharedDegreesObjectScoped,
    candidateDoesNotLeakUnitsAsPhysicalLocations: candidateDoesNotLeakUnitsAsLocations,
    candidateReturnsOnlyThePhysicalLocation: candidateReturnsOnlyThePhysicalLocation,
    candidateRecallsUnitAfterIndexedDbReload: candidateRecallsUnitAfterReload,
    candidatePreservesMultiObjectAmbiguity: candidatePreservesMultiObjectAmbiguity,
    candidateUsesStructuredMemoryForAllQuestions: candidate.reasoningCalls === 0,
    questionReadsDoNotMutateCognitiveState: candidate.readOnly,
    candidatePersistsRelevantNodes: candidate.allRelevantNodesFlushed,
    noBrowserPageErrors: baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B comparing the exact main commit immediately before typed qualifier semantics with the candidate. A single monitoring subject records five distinct measurements with four recognized units (including two objects sharing degrees) and a separate physical location. The test persists only relevant graph nodes through production PersistenceManager, reloads from IndexedDB, then uses normal chat to verify object-scoped typed graph relations, where-vs-unit separation, positive location recall, unit recall, multi-object ambiguity, and read-only question handling.",
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline,
    candidate,
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[fact-locator-pairing-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  let timer;
  const closePromise = browser.close().then(
    () => true,
    error => {
      console.error("[browser-ab] browser.close() rejected:", error?.message || error);
      return true;
    }
  );
  const closed = await Promise.race([
    closePromise,
    new Promise(resolve => {
      timer = setTimeout(() => resolve(false), 5000);
    })
  ]);
  clearTimeout(timer);
  if (!closed) {
    console.error("[browser-ab] Chromium shutdown exceeded 5000ms after page cleanup; force-exiting with the test result.");
    process.exit(process.exitCode ?? 0);
  }
}
