import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4183";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.TOOL_ROUTING_REPORT ||
  "artifacts/tool-routing/tool-choice-paraphrase-browser-ab.json";

const cases = [
  {
    id: "read-web-article-summarize-save",
    prompt: "Read this article about distributed systems at https://example.com/overview, summarize it, and save it to /memory/distributed-systems.txt.",
    expectedPlan: ["web_fetch", "text_summarize", "fs_append"],
    planArgumentChecks: [
      { index: 0, equals: "https://example.com/overview" },
      { index: 2, includes: "/memory/distributed-systems.txt", template: true }
    ],
    expectedAction: "web_fetch",
    actionArgumentChecks: [{ equals: "https://example.com/overview" }]
  },
  {
    id: "read-local-file",
    prompt: "Read /memory/scratchpad.txt",
    expectedPlan: ["fs_list", "fs_read"],
    planArgumentChecks: [{ index: 1, includes: "/memory/scratchpad.txt" }],
    expectedAction: "fs_read",
    actionArgumentChecks: [{ includes: "/memory/scratchpad.txt" }]
  },
  {
    id: "write-scratchpad-file",
    prompt: "write file /memory/scratchpad.txt: benchmark note",
    expectedPlan: ["fs_write"],
    planArgumentChecks: [{ index: 0, equals: "/memory/scratchpad.txt | benchmark note" }],
    expectedAction: "fs_write",
    actionArgumentChecks: [{ equals: "/memory/scratchpad.txt | benchmark note" }]
  },
  {
    id: "search-local-notes",
    prompt: "Search my local notes for quorum lease",
    expectedPlan: ["fs_search"],
    planArgumentChecks: [{ index: 0, equals: "quorum lease" }],
    expectedAction: "fs_search",
    actionArgumentChecks: [{ equals: "quorum lease" }]
  },
  {
    id: "research-summarize-append",
    prompt: "Research Byzantine fault tolerance, summarize the results, and append the summary to /memory/research.txt.",
    expectedPlan: ["web_search", "text_summarize", "fs_append"],
    planArgumentChecks: [
      { index: 0, includes: "Byzantine fault tolerance" },
      { index: 2, includes: "/memory/research.txt", template: true }
    ],
    expectedAction: "web_search",
    actionArgumentChecks: [
      { includes: "Byzantine fault tolerance", excludes: "summarize" }
    ]
  },
  {
    id: "list-files-under-directory",
    prompt: "List files under /memory",
    expectedPlan: ["fs_list"],
    planArgumentChecks: [{ index: 0, equals: "/memory" }],
    expectedAction: "fs_list",
    actionArgumentChecks: [{ equals: "/memory" }]
  },
  {
    id: "list-explicit-directory",
    prompt: "List directory /memory",
    expectedPlan: ["fs_list"],
    planArgumentChecks: [{ index: 0, equals: "/memory" }],
    expectedAction: "fs_list",
    actionArgumentChecks: [{ equals: "/memory" }]
  },
  {
    id: "calculate-expression",
    prompt: "Calculate 17 * 19",
    expectedPlan: ["math_eval"],
    planArgumentChecks: [{ index: 0, equals: "17 * 19" }],
    expectedAction: "math_eval",
    actionArgumentChecks: [{ equals: "17 * 19" }]
  },
  {
    id: "calculate-and-write-result",
    prompt: "Calculate 17 * 19 and write the result to /memory/calculation.txt.",
    expectedPlan: ["math_eval", "fs_write"],
    planArgumentChecks: [
      { index: 0, equals: "17 * 19" },
      { index: 1, includes: "/memory/calculation.txt", template: true }
    ],
    expectedAction: "math_eval",
    actionArgumentChecks: [{ equals: "17 * 19" }]
  },
  {
    id: "open-web-page-and-summarize",
    prompt: "Open https://example.com/manual and summarize it",
    expectedPlan: ["web_fetch", "text_summarize"],
    planArgumentChecks: [{ index: 0, equals: "https://example.com/manual" }],
    expectedAction: "web_fetch",
    actionArgumentChecks: [{ equals: "https://example.com/manual" }]
  },
  {
    id: "run-system-diagnostics",
    prompt: "Run system diagnostics and verify tool health",
    expectedPlan: ["env_explore", "self_test_run"],
    expectedAction: "self_test_run",
    actionArgumentChecks: [{ equals: "fast" }]
  }
];

function normalize(value) {
  return String(value ?? "").replace(/\\s+/g, " ").trim();
}

function checkValue(value, check) {
  const actual = normalize(value);
  if (Object.prototype.hasOwnProperty.call(check, "equals")) {
    return actual === normalize(check.equals);
  }
  if (check.includes && !actual.includes(normalize(check.includes))) return false;
  if (check.excludes && actual.includes(normalize(check.excludes))) return false;
  return true;
}

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(180000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted),
    null,
    { timeout: 180000 }
  );

  const observations = await page.evaluate(testCases => {
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    return testCases.map(testCase => {
      const sharedIntent = typeof agent.toolAffordances?.interpretIntent === "function"
        ? agent.toolAffordances.interpretIntent(testCase.prompt)
        : null;
      const plan = agent.toolAffordances.planToolSequence(testCase.prompt) || [];
      const direct = agent.actionStream.groundGoalToAction(testCase.prompt) || null;
      return {
        id: testCase.id,
        prompt: testCase.prompt,
        sharedIntent: sharedIntent ? {
          kind: sharedIntent.kind || null,
          action: sharedIntent.action ? {
            tool: sharedIntent.action.tool || null,
            args: sharedIntent.action.args == null ? "" : String(sharedIntent.action.args)
          } : null,
          steps: Array.isArray(sharedIntent.steps) ? sharedIntent.steps.map(step => ({
            tool: step?.tool || null,
            args: step?.args == null ? "" : String(step.args),
            argsTemplate: typeof step?.argsTemplate === "string" ? step.argsTemplate : null
          })) : []
        } : null,
        plan: plan.map(step => ({
          tool: step?.tool || null,
          args: step?.args == null ? "" : String(step.args),
          argsTemplate: typeof step?.argsTemplate === "string" ? step.argsTemplate : null
        })),
        directAction: direct ? {
          tool: direct.tool || null,
          args: direct.args == null ? "" : String(direct.args),
          confidence: Number.isFinite(direct.confidence) ? direct.confidence : null,
          rationale: direct.rationale || null
        } : null
      };
    });
  }, cases);

  await page.close();
  return { build, observations, pageErrors };
}

function summarize(run) {
  const results = run.observations.map(observation => {
    const testCase = cases.find(item => item.id === observation.id);
    const planTools = observation.plan.map(step => step.tool);
    const planSequenceCorrect =
      JSON.stringify(planTools) === JSON.stringify(testCase.expectedPlan);
    const planArgumentsCorrect = (testCase.planArgumentChecks || []).every(check => {
      const step = observation.plan[check.index];
      if (!step) return false;
      const actual = check.template ? step.argsTemplate : step.args;
      return checkValue(actual, check);
    });
    const directToolCorrect =
      observation.directAction?.tool === testCase.expectedAction;
    const directArgumentsCorrect = (testCase.actionArgumentChecks || []).every(check =>
      checkValue(observation.directAction?.args, check)
    );
    const sharedIntentMatchesPlan = Boolean(
      observation.sharedIntent &&
      JSON.stringify(observation.sharedIntent.steps) === JSON.stringify(observation.plan)
    );
    const sharedIntentMatchesDirect = Boolean(
      observation.sharedIntent?.action &&
      observation.sharedIntent.action.tool === observation.directAction?.tool &&
      normalize(observation.sharedIntent.action.args) === normalize(observation.directAction?.args)
    );
    return {
      id: observation.id,
      prompt: observation.prompt,
      expectedPlan: testCase.expectedPlan,
      actualPlan: observation.plan,
      planSequenceCorrect,
      planArgumentsCorrect,
      planCorrect: planSequenceCorrect && planArgumentsCorrect,
      expectedDirectAction: testCase.expectedAction,
      actualDirectAction: observation.directAction,
      directToolCorrect,
      directArgumentsCorrect,
      directCorrect: directToolCorrect && directArgumentsCorrect,
      sharedIntent: observation.sharedIntent,
      sharedIntentMatchesPlan,
      sharedIntentMatchesDirect,
      sharedIntentConsistent: sharedIntentMatchesPlan && sharedIntentMatchesDirect
    };
  });

  return {
    cases: results,
    planCorrect: results.filter(item => item.planCorrect).length,
    planTotal: results.length,
    planAccuracy: results.filter(item => item.planCorrect).length / Math.max(1, results.length),
    directCorrect: results.filter(item => item.directCorrect).length,
    directTotal: results.length,
    directAccuracy: results.filter(item => item.directCorrect).length / Math.max(1, results.length),
    sharedIntentCorrect: results.filter(item => item.sharedIntentConsistent).length,
    sharedIntentTotal: results.length,
    sharedIntentAccuracy: results.filter(item => item.sharedIntentConsistent).length / Math.max(1, results.length),
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probeBuild(browser, "baseline", baselineUrl));
  const candidate = summarize(await probeBuild(browser, "candidate", candidateUrl));
  const baselineHasRoutingBlindSpots =
    baseline.planCorrect < baseline.planTotal ||
    baseline.directCorrect < baseline.directTotal;
  const gates = {
    candidatePlanDoesNotRegress: candidate.planAccuracy >= baseline.planAccuracy,
    candidateDirectToolAndArgumentSelectionDoesNotRegress:
      candidate.directAccuracy >= baseline.directAccuracy,
    candidateProducesEveryExpectedToolSequence:
      candidate.planCorrect === candidate.planTotal,
    candidateSelectsEveryExpectedDirectToolAndArgument:
      candidate.directCorrect === candidate.directTotal,
    candidateUsesOneSharedIntentForPlanningAndExecution:
      candidate.sharedIntentCorrect === candidate.sharedIntentTotal,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };
  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B. Eleven natural-language prompts cover local file reads/search/writes, directory listing, web-page reads/fetches, web research plus summarization and persistence, arithmetic, mixed arithmetic-plus-save intent, and diagnostics. Both multi-step planning and direct tool/argument selection are measured.",
    baseline,
    candidate,
    baselineHasRoutingBlindSpots,
    gates,
    promotionEligible: baselineHasRoutingBlindSpots && Object.values(gates).every(Boolean)
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!Object.values(gates).every(Boolean)) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
