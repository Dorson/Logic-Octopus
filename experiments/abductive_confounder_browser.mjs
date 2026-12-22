#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const targetUrl = (process.env.PAGES_URL || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const outputPath = process.env.ABDUCTIVE_BROWSER_REPORT_OUT ||
  "artifacts/flywheel/abductive-confounder-browser.json";

const pageErrors = [];
const consoleErrors = [];
const requestFailures = [];
const badResponses = [];

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});

let probe;
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "allow",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);

  page.on("pageerror", error => pageErrors.push(String(error.stack || error.message).slice(0, 2000)));
  page.on("console", message => {
    if (message.type() !== "error") return;
    const value = String(message.text()).slice(0, 1000);
    if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) consoleErrors.push(value);
  });
  page.on("requestfailed", request => {
    if (request.url().startsWith(targetUrl)) {
      requestFailures.push({
        url: request.url().slice(0, 300),
        error: String(request.failure()?.errorText || "").slice(0, 500),
      });
    }
  });
  page.on("response", response => {
    if (response.status() >= 400 && response.url().startsWith(targetUrl)) {
      badResponses.push({ status: response.status(), url: response.url().slice(0, 300) });
    }
  });

  const response = await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 90_000 });
  if (!response || response.status() >= 400) {
    throw new Error("Production preview failed to load: HTTP " + (response?.status() ?? "no response"));
  }

  await page.waitForFunction(() => {
    const agent = window.Octopus;
    return Boolean(
      agent?._booted === true &&
      agent?.abductiveEngine &&
      typeof agent.abductiveEngine.abductiveDisentangle === "function" &&
      agent?.thoughtChain &&
      typeof agent.thoughtChain.executeCognitiveMethod === "function" &&
      agent?.livingMemoir &&
      typeof agent.livingMemoir.recordScientificRevision === "function"
    );
  }, null, { timeout: 120_000 });

  probe = await page.evaluate(async () => {
    const agent = window.Octopus;
    const engine = agent.abductiveEngine;
    const chain = agent.thoughtChain;

    const makeSdr = (similarities) => {
      const values = Array.isArray(similarities) ? similarities.slice() : [0.1, 0.1];
      let index = 0;
      return {
        b: new Uint32Array(8),
        i: new Uint32Array(8),
        modality: 0,
        complexity: 0.5,
        hybridSimilarity() {
          const value = values[Math.min(index, values.length - 1)];
          index += 1;
          return Number.isFinite(value) ? value : 0.1;
        }
      };
    };

    const makeNode = (id, label, similarities) => ({
      id,
      lbl: label,
      oIds: [],
      oNames: [],
      oRels: [],
      iIds: [],
      sdr: makeSdr(similarities)
    });

    const addEdge = (nodes, sourceId, targetId, relation) => {
      const source = nodes.get(sourceId);
      const target = nodes.get(targetId);
      if (!source || !target) throw new Error("Fixture edge refers to a missing node");
      source.oIds.push(targetId);
      source.oNames.push(target.lbl);
      source.oRels.push(relation || "causes");
      target.iIds.push(sourceId);
    };

    const snapshotEdges = nodes => Array.from(nodes.values())
      .flatMap(source => source.oIds.map((targetId, index) => ({
        source: source.lbl,
        target: nodes.get(targetId)?.lbl || targetId,
        relation: source.oRels[index] || null
      })))
      .sort((a, b) =>
        a.source.localeCompare(b.source) ||
        a.target.localeCompare(b.target) ||
        String(a.relation).localeCompare(String(b.relation))
      );

    const createFixture = (withCommonParentFork = false) => {
      const nodes = new Map([
        ["treatment-id", makeNode("treatment-id", "treatment", [0.02, 0.02])],
        ["outcome-id", makeNode("outcome-id", "outcome", [0.02, 0.02])],
        ["grounds-id", makeNode("grounds-id", "grounds", [0.12, 0.12])],
        ["background-id", makeNode("background-id", "background", [0.01, 0.01])]
      ]);
      addEdge(nodes, "treatment-id", "outcome-id", "causes");
      if (withCommonParentFork) {
        addEdge(nodes, "grounds-id", "treatment-id", "causes");
        addEdge(nodes, "grounds-id", "outcome-id", "causes");
      }
      const graph = {
        nodes,
        addCalls: 0,
        removeCalls: 0,
        findId(label) {
          const normalized = String(label || "").toLowerCase().trim();
          for (const node of nodes.values()) {
            if (node.lbl.toLowerCase() === normalized) return node.id;
          }
          return null;
        },
        hasNeighbor(source, targetId) {
          return Boolean(source?.oIds?.includes(targetId));
        },
        addNeighbor() {
          this.addCalls += 1;
          throw new Error("abductive hypothesis probe attempted an unexpected graph addition");
        },
        removeNeighbor() {
          this.removeCalls += 1;
          throw new Error("abductive hypothesis probe attempted an unexpected graph deletion");
        }
      };
      const memoirCalls = [];
      const fixtureAgent = {
        graph,
        semanticSpace: {
          getContextVector() {
            return { b: new Uint32Array(8), i: new Uint32Array(8) };
          }
        },
        livingMemoir: {
          async recordScientificRevision(...args) {
            memoirCalls.push(args);
            return true;
          },
          async auditAgainstBeliefs(...args) {
            memoirCalls.push(args);
            return true;
          }
        }
      };
      return { graph, fixtureAgent, memoirCalls, initialEdges: snapshotEdges(nodes) };
    };

    const previousPaused = window.isPaused;
    const previousEngineAgent = engine.agent;
    const previousDetect = chain.detectDataType;
    const previousSelect = chain.probabilisticSelectMethod;
    const previousCounters = {
      totalBranchesEvaluated: chain.totalBranchesEvaluated,
      totalRevisionsExecuted: chain.totalRevisionsExecuted,
      totalMindChanges: chain.totalMindChanges
    };
    const wasWorkerPaused = agent.workerBridge?.isPaused === true;
    const busEvents = [];
    const unsubscribe = typeof agent.bus?.on === "function"
      ? agent.bus.on("SYS_LOG", event => {
          if (event?.type === "ABDUCTION_HYPOTHESIS" || event?.type === "ABDUCTION") {
            busEvents.push({ type: event.type, message: String(event.msg || "").slice(0, 500) });
          }
        })
      : null;

    let candidateOnly;
    let commonParent;
    let caller;
    let branches;
    let revised;
    let missingGraph;
    let memoirWithoutReceipt;
    let graphBeforeMemoir;
    let graphAfterMemoir;
    let memoirBefore;
    let memoirAfter;

    try {
      // Prevent the autonomous scheduler from concurrently using the temporarily
      // substituted analyzer input. All references/counters are restored below.
      window.isPaused = true;
      try { agent.workerBridge?.pause?.(); } catch (_) {}

      const fixture = createFixture(false);
      engine.agent = fixture.fixtureAgent;
      candidateOnly = await engine.abductiveDisentangle(
        "treatment",
        "outcome",
        "possible explanation grounds"
      );
      candidateOnly.graphUnchanged =
        JSON.stringify(snapshotEdges(fixture.graph.nodes)) === JSON.stringify(fixture.initialEdges);
      candidateOnly.graphAddCalls = fixture.graph.addCalls;
      candidateOnly.graphRemoveCalls = fixture.graph.removeCalls;
      candidateOnly.memoirWriteCalls = fixture.memoirCalls.length;

      const forkFixture = createFixture(true);
      engine.agent = forkFixture.fixtureAgent;
      commonParent = await engine.abductiveDisentangle(
        "treatment",
        "outcome",
        "possible explanation grounds"
      );
      commonParent.graphUnchanged =
        JSON.stringify(snapshotEdges(forkFixture.graph.nodes)) === JSON.stringify(forkFixture.initialEdges);
      commonParent.graphAddCalls = forkFixture.graph.addCalls;
      commonParent.graphRemoveCalls = forkFixture.graph.removeCalls;
      commonParent.memoirWriteCalls = forkFixture.memoirCalls.length;

      // Exercise the real FocusedThoughtChainEngine caller and all three branch
      // executions while the real AbductiveEngine instance receives only the
      // controlled fixture graph.
      const callerFixture = createFixture(false);
      engine.agent = callerFixture.fixtureAgent;
      chain.detectDataType = () => ({ CAUSAL_LOGIC: 1 });
      chain.probabilisticSelectMethod = () => "CAUSAL_LOGIC";

      caller = await chain.executeCognitiveMethod(
        "CAUSAL_LOGIC",
        "Rainfall causes erosion",
        {
          concept: "rainfall",
          node: { oNames: ["erosion"] },
          entailment: 0.99
        }
      );

      const branchStep = {
        concept: "rainfall",
        premise: "Rainfall causes erosion",
        node: { oNames: ["erosion"] },
        entailment: 0.99
      };
      branches = await chain.exploreThoughtBranches(branchStep, null);

      const causalStep = {
        concept: "rainfall",
        premise: "Rainfall causes erosion",
        stage: "AXIOM",
        selectedMethod: "CAUSAL_LOGIC",
        causalEvidenceStatus: branches.winningBranch?.meta?.evidenceStatus || "UNVERIFIED",
        causalInterventionPerformed: branches.winningBranch?.meta?.interventionPerformed === true,
        entailment: 0.99,
        tag: "[PROVEN]",
        polarity: "[POSITIVE]"
      };
      revised = chain.executeMultiPassRevisions([causalStep], null, 4).revisedSteps[0];

      caller.graphUnchanged =
        JSON.stringify(snapshotEdges(callerFixture.graph.nodes)) === JSON.stringify(callerFixture.initialEdges);
      caller.graphAddCalls = callerFixture.graph.addCalls;
      caller.graphRemoveCalls = callerFixture.graph.removeCalls;
      caller.memoirWriteCalls = callerFixture.memoirCalls.length;

      // Missing graph must remain unresolved; the legacy fail-open verdict was
      // removed on this candidate.
      engine.agent = { graph: null };
      missingGraph = await engine.abductiveDisentangle("treatment", "outcome", "grounds");

      // Production World Models writer must refuse without a one-use validation
      // receipt, before it mutates memo state or touches persistence.
      engine.agent = agent;
      memoirBefore = {
        entryCount: agent.livingMemoir?.data?.chapters?.WORLD_MODELS?.entries?.length ?? null,
        revisionCount: agent.livingMemoir?.data?.chapters?.WORLD_MODELS?.revisionCount ?? null,
        totalRevisions: agent.livingMemoir?.data?.totalRevisions ?? null
      };
      graphBeforeMemoir = agent.graph?.nodes?.size ?? null;
      memoirWithoutReceipt = await agent.livingMemoir.recordScientificRevision(
        "rainfall",
        "erosion",
        "grounds",
        "Synthetic browser-probe claim must not be persisted."
      );
      memoirAfter = {
        entryCount: agent.livingMemoir?.data?.chapters?.WORLD_MODELS?.entries?.length ?? null,
        revisionCount: agent.livingMemoir?.data?.chapters?.WORLD_MODELS?.revisionCount ?? null,
        totalRevisions: agent.livingMemoir?.data?.totalRevisions ?? null
      };
      graphAfterMemoir = agent.graph?.nodes?.size ?? null;
    } finally {
      try { unsubscribe?.(); } catch (_) {}
      engine.agent = previousEngineAgent;
      chain.detectDataType = previousDetect;
      chain.probabilisticSelectMethod = previousSelect;
      chain.totalBranchesEvaluated = previousCounters.totalBranchesEvaluated;
      chain.totalRevisionsExecuted = previousCounters.totalRevisionsExecuted;
      chain.totalMindChanges = previousCounters.totalMindChanges;
      window.isPaused = previousPaused;
      if (!wasWorkerPaused) {
        try { agent.workerBridge?.resume?.(); } catch (_) {}
      }
    }

    const assertions = {
      candidateIsUnverified: candidateOnly?.verdict === "UNVERIFIED_HYPOTHESIS" &&
        candidateOnly?.evidenceStatus === "UNVERIFIED",
      candidateDoesNotClaimIntervention: candidateOnly?.interventionPerformed === false &&
        candidateOnly?.theoryRevised === false && candidateOnly?.graphMutated === false,
      candidateDoesNotMutateGraph: candidateOnly?.graphUnchanged === true &&
        candidateOnly?.graphAddCalls === 0 && candidateOnly?.graphRemoveCalls === 0,
      candidateDoesNotWriteWorldModels: candidateOnly?.memoirWriteCalls === 0,
      structuralForkIsNotInterventionProof: commonParent?.structuralSupport?.commonParentFork === true &&
        commonParent?.verdict === "UNVERIFIED_HYPOTHESIS" &&
        commonParent?.interventionPerformed === false &&
        commonParent?.theoryRevised === false &&
        commonParent?.graphUnchanged === true &&
        commonParent?.memoirWriteCalls === 0,
      thoughtChainCallerIsUnverified: caller?.meta?.evidenceStatus === "UNVERIFIED" &&
        caller?.meta?.interventionPerformed === false &&
        caller?.meta?.theoryRevised === false &&
        caller?.validity <= 0.49 &&
        !/confirmed invariant|theory revised/i.test(caller?.resultText || ""),
      allThreeBranchesStayBelowEvidenceCap: branches?.method === "CAUSAL_LOGIC" &&
        branches?.winningBranch?.score <= 0.49 &&
        (branches?.alternatives || []).length === 2 &&
        branches.alternatives.every(branch => branch.score <= 0.49),
      revisionLoopKeepsCausalStepMaybe: revised?.tag === "[MAYBE]" &&
        revised?.polarity === "[NEUTRAL]",
      callerLeavesGraphAndWorldModelsUnchanged: caller?.graphUnchanged === true &&
        caller?.graphAddCalls === 0 && caller?.graphRemoveCalls === 0 &&
        caller?.memoirWriteCalls === 0,
      missingGraphDoesNotAcceptCausality: missingGraph?.verdict === "UNRESOLVED" &&
        missingGraph?.evidenceStatus === "UNVERIFIED" &&
        missingGraph?.interventionPerformed === false,
      worldModelsWriterRequiresReceipt: memoirWithoutReceipt === false &&
        JSON.stringify(memoirBefore) === JSON.stringify(memoirAfter),
      writerProbeLeavesProductionGraphAlone: graphBeforeMemoir === graphAfterMemoir
    };

    return {
      assertions,
      candidateOnly,
      commonParent,
      caller,
      branchScores: {
        winning: branches?.winningBranch?.score ?? null,
        alternatives: (branches?.alternatives || []).map(branch => branch.score)
      },
      revisionLoop: { tag: revised?.tag, polarity: revised?.polarity },
      missingGraph,
      worldModelsReceiptGate: {
        rejectedWithoutReceipt: memoirWithoutReceipt === false,
        before: memoirBefore,
        after: memoirAfter
      },
      busEvents,
      productionGraphNodeCount: graphBeforeMemoir
    };
  });

  const browserAssertions = {
    zeroPageErrors: pageErrors.length === 0,
    zeroConsoleErrors: consoleErrors.length === 0,
    zeroRequestFailures: requestFailures.length === 0,
    zeroBadResponses: badResponses.length === 0
  };
  const assertions = { ...probe.assertions, ...browserAssertions };
  const failures = Object.entries(assertions).filter(([, value]) => value !== true);
  const report = {
    generatedAt: new Date().toISOString(),
    appUrl: targetUrl,
    sourceSha: process.env.COGNITIVE_SOURCE_SHA || null,
    browser: "Chromium",
    status: failures.length === 0 ? "PASS" : "FAIL",
    assertionCount: Object.keys(assertions).length,
    assertions,
    failures: failures.map(([name, value]) => ({ name, value })),
    pageErrors,
    consoleErrors,
    requestFailures,
    badResponses,
    probe
  };

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log("Abductive confounder browser report: " + outputPath);
  console.log("Status: " + report.status + " (" + (report.assertionCount - report.failures.length) +
    "/" + report.assertionCount + " assertions)");
  if (failures.length) {
    throw new Error("Abductive confounder production-browser assertions failed: " +
      failures.map(([name]) => name).join(", "));
  }

  await context.close();
} finally {
  await browser.close();
}
