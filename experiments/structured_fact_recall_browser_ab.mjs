import { chromium } from "playwright";

const baselineUrl = process.env.FACT_MEMORY_BASELINE_URL || process.env.BASELINE_URL || "http://127.0.0.1:4175";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const reportPath = process.env.FACT_MEMORY_REPORT ||
  "artifacts/fact-memory/structured-fact-recall-browser-ab.json";
const callTimeoutMs = Number(process.env.FACT_MEMORY_CALL_TIMEOUT_MS) || 6000;
const hostRpcTimeoutMs = Number(process.env.FACT_MEMORY_HOST_RPC_TIMEOUT_MS) || 30000;
const agentBootTimeoutMs = Number(process.env.FACT_MEMORY_AGENT_BOOT_TIMEOUT_MS) || 90000;
let activeBuild = "startup";
let activePhase = "browser launch";

function withHostDeadline(operation, label, timeoutMs = hostRpcTimeoutMs) {
  let timer;
  return Promise.race([
    Promise.resolve().then(operation),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label + " exceeded host-side deadline of " + timeoutMs + " ms.")), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function settleBrowserOperation(operation, label, timeoutMs = 5000) {
  let timer;
  const settled = Promise.resolve()
    .then(operation)
    .then(
      () => true,
      error => {
        console.error("[fact-memory-ab] " + label + " rejected:", error?.message || error);
        return true;
      },
    );
  try {
    return await Promise.race([
      settled,
      new Promise(resolve => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function closePageBounded(page, label) {
  const closed = await settleBrowserOperation(() => page.close(), label);
  if (!closed) console.warn("[fact-memory-ab] " + label + " exceeded 5000ms; browser-level cleanup will follow.");
  return closed;
}

async function closeBrowserBounded(browser) {
  return settleBrowserOperation(() => browser.close(), "Chromium shutdown");
}

async function evaluateBounded(page, callback, args, label, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      page.evaluate(callback, args),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(
          `Browser phase "${label}" exceeded ${timeoutMs} ms.`
        )), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const assertions = [
  "The zephyrite gauge measures pressure in kilopascals.",
  "The fjord lantern emits amber light.",
  "The zephyrite gauge records temperature in degrees Celsius."
];
const questions = [
  { text: "What does zephyrite gauge measure?", expected: "pressure", excluded: "temperature" },
  { text: "What does zephyrite gauge record?", expected: "temperature", excluded: "pressure" },
  { text: "Where does zephyrite gauge measure pressure?", expected: "kilopascals", excluded: "degrees celsius" },
  { text: "Where does zephyrite gauge record temperature?", expected: "degrees celsius", excluded: "kilopascals" }
];

const normalize = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();

function logPhase(build, phase) {
  console.log(`[fact-memory-ab] ${new Date().toISOString()} ${build}: ${phase}`);
}

async function waitForAgent(page, build) {
  const phase = build + ": wait for AgentCore boot";
  logPhase(build, "agent boot wait started");
  try {
    await withHostDeadline(
      () => page.waitForFunction(
        () => Boolean(window.isPaused === true && window.Octopus && window.Octopus._booted),
        null,
        { timeout: agentBootTimeoutMs }
      ),
      phase,
      agentBootTimeoutMs + 5000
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
    console.error("[fact-memory-ab] " + build + ": AgentCore boot failed: " + (error?.message || error) + "; snapshot=" + JSON.stringify(snapshot));
    throw error;
  }
}

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(10000);
  // Hold autonomous cycles before main.js can reset isPaused to false. The
  // test still invokes real AgentCore.handleUser() explicitly; only background
  // cognition is suspended so it cannot starve the browser during startup.
  await page.addInitScript(() => {
    let paused = true;
    Object.defineProperty(window, "isPaused", {
      configurable: false,
      enumerable: true,
      get: () => paused,
      set: value => { if (value === true) paused = true; },
    });
  });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") pageErrors.push("console: " + message.text());
  });
  page.on("requestfailed", request => {
    pageErrors.push("requestfailed: " + request.method() + " " + request.url() + " :: " + (request.failure()?.errorText || "failed"));
  });
  let phase = "page.goto";
  activeBuild = build;
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") pageErrors.push("console: " + message.text());
  });
  page.on("requestfailed", request => {
    pageErrors.push("requestfailed: " + request.method() + " " + request.url() + " :: " + (request.failure()?.errorText || "failed"));
  });

  try {
    activePhase = phase;
    logPhase(build, "page.goto started");
    await withHostDeadline(
      () => page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 }),
      build + ": page.goto",
      25000
    );
    logPhase(build, "page.goto completed");
    phase = "agent boot";
    activePhase = phase;
    logPhase(build, phase);
    await waitForAgent(page, build);

    phase = "fact ingestion and persistence";
    activePhase = phase;
    logPhase(build, phase + " started");
    const ingestion = await evaluateBounded(page, async ({ assertions, questions, callTimeoutMs }) => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const withTimeout = (promise, label) => {
      let timer;
      return Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(
            `${label} exceeded ${callTimeoutMs} ms`
          )), callTimeoutMs);
        }),
      ]).finally(() => clearTimeout(timer));
    };
    const agent = window.Octopus;
    if (!agent) throw new Error("The application did not expose window.Octopus.");
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const acceptedSpeechActs = assertions.map(text => agent.dialogue.classifySpeechAct(text));
    const ingestedTexts = [];
    const originalIngest = agent.ingest.bind(agent);
    agent.ingest = (...args) => {
      ingestedTexts.push(String(args[0] || ""));
      return originalIngest(...args);
    };

    // Isolate factual storage from free-form response generation while keeping
    // AgentCore.handleUser(), dialogue classification and production ingestion real.
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async () => ({ text: "Acknowledged." });
    try {
      for (const assertion of assertions) {
        await withTimeout(
          agent.handleUser(assertion),
          "AgentCore.handleUser during fact ingestion",
        );
      }
    } finally {
      agent.reasoning.process = originalProcess;
      agent.ingest = originalIngest;
    }

    const deadline = Date.now() + 20000;
    let tokenPresence = {};
    while (Date.now() < deadline) {
      const labels = new Set(
        Array.from(agent.workingMemory.nodes.values()).map(node => norm(node.lbl))
      );
      tokenPresence = Object.fromEntries(
        ["zephyrite", "gauge", "measures", "pressure", "kilopascals", "records", "temperature"]
          .map(label => [label, labels.has(label)])
      );
      if (tokenPresence.zephyrite && tokenPresence.kilopascals && tokenPresence.temperature) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }

    const graph = agent.graph;
    const subjectNode = Array.from(graph.nodes.values()).find(
      node => norm(node.lbl) === "zephyrite gauge"
    );
    const readEdges = node => {
      const edges = {};
      if (!node) return edges;
      for (let index = 0; index < (node.oIds || []).length; index++) {
        const relation = norm(node.oRels?.[index]);
        if (!relation) continue;
        const target = graph.nodes.get(node.oIds[index]);
        edges[relation] = norm(target?.lbl || node.oNames?.[index]);
      }
      return edges;
    };
    const edgesBeforeReload = readEdges(subjectNode);
    const answersBeforeReload = questions.map(query => ({
      question: query.text,
      answer: typeof agent.knowledge.answerQuestionFromMemory === "function"
        ? agent.knowledge.answerQuestionFromMemory(query.text)
        : null
    }));

    // Exercise the production PersistenceManager for these exact fact nodes.
    // Other unrelated graph dirt remains queued; the test does not flush or
    // mutate the rest of the user's knowledge graph.
    const requiredIds = subjectNode
      ? [subjectNode.id, ...(subjectNode.oIds || [])]
      : [];
    const persistenceDirtySet = graph.persistenceDirtySet || graph.dirtySet;
    const requiredIdSet = new Set(requiredIds);
    const deferredDirtyIds = persistenceDirtySet
      ? Array.from(persistenceDirtySet).filter(id => !requiredIdSet.has(id))
      : [];
    if (persistenceDirtySet && requiredIds.length > 0) {
      persistenceDirtySet.clear();
      for (const id of requiredIds) persistenceDirtySet.add(id);
      await withTimeout(
        agent.persistence.saveDirty(),
        "PersistenceManager.saveDirty",
      );
      for (const id of deferredDirtyIds) persistenceDirtySet.add(id);
    }
    const unsavedRequiredIds = requiredIds.filter(id => persistenceDirtySet?.has(id));

    return {
      acceptedSpeechActs,
      ingestedAssertions: ingestedTexts.length,
      tokenPresence,
      edgesBeforeReload,
      answersBeforeReload,
      requiredIdsFlushed: requiredIds.length > 0 && unsavedRequiredIds.length === 0,
      requiredIds,
      unsavedRequiredIds,
      deferredDirtyCount: deferredDirtyIds.length
    };
  }, { assertions, questions, callTimeoutMs },
  "fact ingestion and persistence",
  callTimeoutMs * (assertions.length + 1) + 8000);
    logPhase(build, "fact ingestion and persistence completed");

    // A new document must restore the typed relations from IndexedDB before
    // normal chat can answer. This guards against a session-only memory fix.
    phase = "reload and agent boot";
    activePhase = phase;
    logPhase(build, phase + " started");
    await withHostDeadline(
      () => page.reload({ waitUntil: "domcontentloaded", timeout: 20000 }),
      build + ": page.reload",
      25000
    );
    await waitForAgent(page, build);

    phase = "post-reload fact retrieval";
    activePhase = phase;
    logPhase(build, phase + " started");
    const retrieval = await evaluateBounded(page, async ({ questions, callTimeoutMs }) => {
    const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    const withTimeout = (promise, label) => {
      let timer;
      return Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(
            `${label} exceeded ${callTimeoutMs} ms`
          )), callTimeoutMs);
        }),
      ]).finally(() => clearTimeout(timer));
    };
    const agent = window.Octopus;
    if (!agent) throw new Error("AgentCore was not restored after page reload.");
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const graph = agent.graph;
    const subjectNode = Array.from(graph.nodes.values()).find(
      node => norm(node.lbl) === "zephyrite gauge"
    );
    const edgesAfterReload = {};
    if (subjectNode) {
      for (let index = 0; index < (subjectNode.oIds || []).length; index++) {
        const relation = norm(subjectNode.oRels?.[index]);
        if (!relation) continue;
        const target = graph.nodes.get(subjectNode.oIds[index]);
        edgesAfterReload[relation] = norm(target?.lbl || subjectNode.oNames?.[index]);
      }
    }

    // The test measures whether exact memory matches bypass the general reasoner.
    // Keep that routing boundary real, but replace expensive general reasoning
    // with a deterministic sentinel so the baseline cannot hang on model work.
    let reasoningCalls = 0;
    const reasonerInputs = [];
    const originalProcess = agent.reasoning.process.bind(agent.reasoning);
    agent.reasoning.process = async (...args) => {
      reasoningCalls++;
      reasonerInputs.push(String(args[0] || ""));
      return { text: `GENERAL_REASONER_SENTINEL: ${String(args[0] || "")}` };
    };

    const qaCallsBefore = agent.qaEngine?.totalQueriesExecuted ?? null;
    const tensorsBefore = agent.tensorPathEngine?.boundTensorHistory?.length ?? null;
    const queryResults = [];
    try {
      for (const query of questions) {
        const startedAt = performance.now();
        const reply = await withTimeout(
          agent.handleUser(query.text),
          `AgentCore.handleUser after reload for "${query.text}"`,
        );
        queryResults.push({
          question: query.text,
          expected: query.expected,
          excluded: query.excluded,
          reply: String(reply || ""),
          elapsedMs: Number((performance.now() - startedAt).toFixed(2))
        });
      }
    } finally {
      agent.reasoning.process = originalProcess;
    }

    const qaCallsAfter = agent.qaEngine?.totalQueriesExecuted ?? null;
    const tensorsAfter = agent.tensorPathEngine?.boundTensorHistory?.length ?? null;

    // Exercise the new behavior directly: with an exact prior typed fact already
    // persisted, self-assessment must consult it before attempting tensor cleanup.
    // Count calls to answerQuestion() so a structured-memory match cannot be
    // misreported if the tensor fallback also ran.
    const qaEngine = agent.qaEngine;
    if (!qaEngine || typeof qaEngine.autonomousVerifyAssertion !== "function") {
      throw new Error("AgentCore does not expose autonomousVerifyAssertion().");
    }
    let qaTensorFallbackCalls = 0;
    const originalQaAnswerQuestion = qaEngine.answerQuestion;
    if (typeof originalQaAnswerQuestion === "function") {
      qaEngine.answerQuestion = function (...args) {
        qaTensorFallbackCalls++;
        return originalQaAnswerQuestion.apply(this, args);
      };
    }
    let selfAssessment = null;
    try {
      selfAssessment = await withTimeout(
        Promise.resolve(qaEngine.autonomousVerifyAssertion("The zephyrite gauge measures pressure.")),
        "autonomousVerifyAssertion with prior structured fact",
      );
    } finally {
      if (typeof originalQaAnswerQuestion === "function") {
        qaEngine.answerQuestion = originalQaAnswerQuestion;
      }
    }

    // Separate positive control: the QA primitive receives the original sentence
    // directly. Its result is not counted as retrieval from persisted graph memory.
    let directQa = null;
    try {
      directQa = agent.qaEngine.answerQuestion(
        questions[0].text,
        "The zephyrite gauge measures pressure in kilopascals.",
        ["pressure", "kilopascals", "temperature", "voltage"]
      );
    } catch (error) {
      directQa = { error: error.message };
    }

    return {
      edgesAfterReload,
      queryResults,
      reasoningCalls,
      reasonerInputs,
      qaCallDeltaDuringNormalChat:
        qaCallsBefore === null || qaCallsAfter === null ? null : qaCallsAfter - qaCallsBefore,
      tensorHistoryDeltaDuringNormalChat:
        tensorsBefore === null || tensorsAfter === null ? null : tensorsAfter - tensorsBefore,
      qaTensorFallbackCalls,
      selfAssessment: selfAssessment ? {
        parseEligible: selfAssessment.parseEligible === true,
        verificationStatus: String(selfAssessment.verificationStatus || ""),
        retrievalSource: String(selfAssessment.retrievalSource || ""),
        structuredMemorySource: String(selfAssessment.structuredMemorySource || ""),
        retrievedAnswer: String(selfAssessment.retrievedAnswer || ""),
        retrievalMatchesExpected: selfAssessment.retrievalMatchesExpected === true,
        internallyConsistent: selfAssessment.internallyConsistent === true,
        verified: selfAssessment.verified === true,
        independentEvidence: selfAssessment.independentEvidence === true,
        normalizedAssertion: String(selfAssessment.normalizedAssertion || ""),
      } : null,
      directQaAnswer: directQa?.bestMatchConcept || null,
      directQaSimilarity: directQa?.similarity ?? null
    };
    }, { questions, callTimeoutMs }, "post-reload fact retrieval", callTimeoutMs * questions.length + 8000);
    logPhase(build, "post-reload fact retrieval completed");

    return { build, ingestion, retrieval, pageErrors };
  } catch (error) {
    activePhase = phase;
    throw new Error(`${build} build failed during ${phase}: ${error?.message || error}`);
  } finally {
    await closePageBounded(page, `${build}: page cleanup`);
  }
}

function summarize(run) {
  const queryResults = run.retrieval.queryResults;
  const exactAnswers = queryResults.map(item => {
    const reply = normalize(item.reply);
    return {
      question: item.question,
      reply: item.reply,
      containsExpected: reply.includes(normalize(item.expected)),
      excludesCompetingFact: !reply.includes(normalize(item.excluded)),
      elapsedMs: item.elapsedMs
    };
  });

  return {
    acceptedSpeechActs: run.ingestion.acceptedSpeechActs,
    ingestedAssertions: run.ingestion.ingestedAssertions,
    tokenPresence: run.ingestion.tokenPresence,
    edgesBeforeReload: run.ingestion.edgesBeforeReload,
    answersBeforeReload: run.ingestion.answersBeforeReload,
    answersBeforeReloadCount: (run.ingestion.answersBeforeReload || []).filter(item =>
      item.answer && normalize(item.answer.text).includes(
        normalize(questions.find(query => query.text === item.question)?.expected)
      )
    ).length,
    requiredIdsFlushed: run.ingestion.requiredIdsFlushed,
    requiredIds: run.ingestion.requiredIds,
    unsavedRequiredIds: run.ingestion.unsavedRequiredIds,
    deferredDirtyCount: run.ingestion.deferredDirtyCount,
    edgesAfterReload: run.retrieval.edgesAfterReload,
    exactAnswers,
    exactAnswerCount: exactAnswers.filter(x => x.containsExpected && x.excludesCompetingFact).length,
    reasoningCallsForFourQuestions: run.retrieval.reasoningCalls,
    reasonerInputs: run.retrieval.reasonerInputs || [],
    generalReasonerSentinelAnswers: queryResults.filter(item =>
      normalize(item.reply).startsWith("general_reasoner_sentinel:")
    ).length,
    qaCallDeltaDuringNormalChat: run.retrieval.qaCallDeltaDuringNormalChat,
    tensorHistoryDeltaDuringNormalChat: run.retrieval.tensorHistoryDeltaDuringNormalChat,
    qaTensorFallbackCalls: run.retrieval.qaTensorFallbackCalls,
    selfAssessment: run.retrieval.selfAssessment,
    directQaAnswer: run.retrieval.directQaAnswer,
    directQaSimilarity: run.retrieval.directQaSimilarity,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  logPhase("baseline", "probe start");
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  logPhase("baseline", "probe complete");
  logPhase("candidate", "probe start");
  const candidate = await probeBuild(browser, "candidate", candidateUrl);
  logPhase("candidate", "probe complete");
  const baselineSummary = summarize(baseline);
  const candidateSummary = summarize(candidate);

  const hasExpectedEdges = edges =>
    edges.measures === "pressure" &&
    edges["measures_in:pressure"] === "fact_locator:pressure|kilopascals" &&
    edges.records === "temperature" &&
    edges["records_in:temperature"] === "fact_locator:temperature|degrees celsius";

  const sameEdges = (left, right) =>
    JSON.stringify(left || {}) === JSON.stringify(right || {});
  const gates = {
    baselineStoresTypedAssertionEdges:
      hasExpectedEdges(baselineSummary.edgesBeforeReload),
    baselinePersistsTypedEdgesAcrossReload:
      baselineSummary.requiredIdsFlushed && hasExpectedEdges(baselineSummary.edgesAfterReload),
    baselineAnswersAllFourDialogueQueries:
      baselineSummary.exactAnswerCount === questions.length &&
      baselineSummary.answersBeforeReloadCount === questions.length,
    candidatePreservesExistingDialogueMemoryPath:
      hasExpectedEdges(candidateSummary.edgesBeforeReload) &&
      candidateSummary.requiredIdsFlushed &&
      hasExpectedEdges(candidateSummary.edgesAfterReload) &&
      candidateSummary.exactAnswerCount === questions.length &&
      candidateSummary.answersBeforeReloadCount === questions.length,
    dialogueMemoryParityWithPreFeatureMain:
      sameEdges(baselineSummary.edgesBeforeReload, candidateSummary.edgesBeforeReload) &&
      sameEdges(baselineSummary.edgesAfterReload, candidateSummary.edgesAfterReload) &&
      baselineSummary.exactAnswerCount === candidateSummary.exactAnswerCount &&
      baselineSummary.reasoningCallsForFourQuestions === 0 &&
      candidateSummary.reasoningCallsForFourQuestions === 0,
    baselineUsesTensorFallbackForSelfAssessment:
      baselineSummary.qaTensorFallbackCalls === 1 &&
      baselineSummary.selfAssessment?.parseEligible === true &&
      baselineSummary.selfAssessment?.verified === false &&
      baselineSummary.selfAssessment?.independentEvidence === false,
    candidateUsesPriorStructuredMemoryForSelfAssessment:
      candidateSummary.qaTensorFallbackCalls === 0 &&
      candidateSummary.selfAssessment?.parseEligible === true &&
      candidateSummary.selfAssessment?.retrievalSource === "structured-memory" &&
      candidateSummary.selfAssessment?.structuredMemorySource === "structured-memory" &&
      candidateSummary.selfAssessment?.retrievalMatchesExpected === true &&
      candidateSummary.selfAssessment?.internallyConsistent === true,
    candidateDoesNotPromoteInternalMemoryToExternalTruth:
      candidateSummary.selfAssessment?.verified === false &&
      candidateSummary.selfAssessment?.independentEvidence === false,
    candidateUsesMemoryInsteadOfGeneralReasoner:
      candidateSummary.reasoningCallsForFourQuestions === 0 &&
      candidateSummary.qaCallDeltaDuringNormalChat === 0 &&
      candidateSummary.tensorHistoryDeltaDuringNormalChat === 0,
    candidateDoesNotInvokeGeneralReasoner:
      candidateSummary.reasoningCallsForFourQuestions === 0 &&
      candidateSummary.generalReasonerSentinelAnswers === 0,
    directQaPositiveControl:
      baselineSummary.directQaAnswer === "pressure" &&
      candidateSummary.directQaAnswer === "pressure",
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium A/B of the full app on the exact main commit immediately before this PR and the candidate. The existing dialogue memory route is a parity control: both builds ingest three declarative assertions via real AgentCore.handleUser(), persist typed predicate/locator edges through production IndexedDB, reload, and answer four questions without the general reasoner. The feature-specific probe then calls real AgentCore.qaEngine.autonomousVerifyAssertion() on a claim supported by that persisted fact. The pre-feature baseline is expected to use tensor fallback; the candidate must return a unique positive structured-memory match without calling tensor answerQuestion(). Both paths must remain verified=false and independentEvidence=false. A separate direct-source QA positive control is not counted as stored-memory retrieval. A test-only init script pauses autonomous background cycles before main.js startup; the real AgentCore boot and application ingestion/persistence/retrieval paths remain intact. Calls and browser phases are bounded.",
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    raw: { baseline: { ingestion: baseline.ingestion, retrieval: baseline.retrieval }, candidate: { ingestion: candidate.ingestion, retrieval: candidate.retrieval } }
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[fact-memory-ab] fatal:", error);
  try {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    await fs.mkdir(path.dirname(reportPath), { recursive: true });
    await fs.writeFile(reportPath, JSON.stringify({
      status: "FAIL",
      generatedAt: new Date().toISOString(),
      error: error?.stack || String(error),
      boundedCallTimeoutMs: callTimeoutMs,
    }, null, 2));
  } catch (reportError) {
    console.error("[fact-memory-ab] could not write failure report:", reportError);
  }
  process.exitCode = 1;
} finally {
  const closed = await closeBrowserBounded(browser);
  if (!closed) {
    console.error("[fact-memory-ab] Chromium shutdown exceeded 5000ms after evidence capture; force-exiting with the test result.");
    process.exit(process.exitCode ?? 0);
  }
}
