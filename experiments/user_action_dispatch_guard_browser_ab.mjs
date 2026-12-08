import assert from "node:assert/strict";
import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const reportPath = process.env.ACTION_DISPATCH_GUARD_REPORT ||
  "artifacts/action-dispatch/user-action-dispatch-guard-browser-ab.json";

const noActionPrompts = [
  "I am thinking aloud about why long-term projects succeed or fail. Help me discuss the trade-offs before choosing an action.",
  "I want to discuss possible causes of the outage before we attempt any diagnosis.",
  "Let's consider what our peers might know about replicated voting; do not query or contact other nodes.",
  "I am reflecting on earlier discussions about the project, but I am not asking to retrieve anything.",
  "Explain the idea of overlap between two sets; do not calculate a particular pair.",
  "Can we discuss why task plans sometimes need revision without updating the live plan?",
  "Let's talk about bridge concepts in graphs at a high level, with no graph inspection.",
  "I'm curious what a live system scan might reveal, but I am not asking you to run one.",
  "What is a useful way to think about building reliable systems when there is no immediate operation to perform?",
  "I am exploring options and weighing possible approaches. Do not execute anything yet.",
  "Can we talk through the advantages and disadvantages of different ways to organize a complex project?"
];

const actionPrompts = [
  "List files under /memory",
  "Search my local notes for quorum lease and discuss the findings.",
  "Do not run diagnostics, but search my local notes for quorum lease.",
  "Do not run diagnostics but search my local notes for quorum lease."
];

async function probe(browser, build, url) {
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

  const observations = await page.evaluate(async ({ noActionPrompts, actionPrompts }) => {
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}

    const toolForge = agent.ToolForge;
    const originals = {
      process: agent.reasoning.process,
      evaluateThought: agent.reasoning.evaluateThought,
      reply: agent.reply,
      ingest: agent.ingest,
      use: toolForge.use,
      answerQuestionFromMemory: agent.knowledge?.answerQuestionFromMemory,
      episodicMemory: agent.episodicMemory
    };
    const calls = [];
    const fixtureActionText = "The test fixture proposed an operation. Action: fs_list(/memory)";

    // Match each positive control to its expected executable tool. The test
    // verifies that the guard preserves the selected action, not merely that
    // some arbitrary tool call still gets through.
    agent.reasoning.process = async input => {
      const lower = String(input).toLowerCase();
      if (lower.includes("do not run diagnostics")) {
        return { text: "The test fixture selected a local-note search. Action: fs_search(quorum lease)" };
      }
      if (lower.includes("quorum lease")) {
        return { text: "The test fixture found a local-note search. Action: fs_search(quorum lease and discuss the findings)" };
      }
      return { text: fixtureActionText };
    };
    agent.reasoning.evaluateThought = async () => ({ score: 1, reason: "deterministic browser fixture" });
    agent.reply = async () => {};
    agent.ingest = () => {};
    if (agent.knowledge) agent.knowledge.answerQuestionFromMemory = () => null;
    agent.episodicMemory = null;
    toolForge.use = async (tool, args, options) => {
      calls.push({ tool, args: String(args ?? ""), transactional: Boolean(options?.transactional) });
      return { result: "fixture tool result" };
    };

    const runPrompt = async prompt => {
      const start = calls.length;
      await agent.handleUser(prompt);
      return calls.slice(start);
    };

    const noAction = [];
    const actions = [];
    try {
      for (const prompt of noActionPrompts) {
        noAction.push({ prompt, dispatched: await runPrompt(prompt) });
      }
      for (const prompt of actionPrompts) {
        actions.push({ prompt, dispatched: await runPrompt(prompt) });
      }
    } finally {
      agent.reasoning.process = originals.process;
      agent.reasoning.evaluateThought = originals.evaluateThought;
      agent.reply = originals.reply;
      agent.ingest = originals.ingest;
      toolForge.use = originals.use;
      if (agent.knowledge && originals.answerQuestionFromMemory) {
        agent.knowledge.answerQuestionFromMemory = originals.answerQuestionFromMemory;
      }
      agent.episodicMemory = originals.episodicMemory;
    }

    return { noAction, actions };
  }, { noActionPrompts, actionPrompts });

  await page.close();
  return { build, ...observations, pageErrors };
}

function summarize(run) {
  return {
    build: run.build,
    noActionTotal: run.noAction.length,
    noActionSuppressed: run.noAction.filter(item => item.dispatched.length === 0).length,
    noActionFalseDispatches: run.noAction.filter(item => item.dispatched.length > 0),
    actionTotal: run.actions.length,
    actionDispatched: run.actions.filter(item => item.dispatched.length === 1).length,
    actionFalseAbstentions: run.actions.filter(item => item.dispatched.length === 0),
    dispatchedToolsForActions: run.actions.map(item => ({
      prompt: item.prompt,
      tools: item.dispatched.map(call => call.tool),
      args: item.dispatched.map(call => call.args)
    })),
    actionToolAndArgumentSelectionCorrect: run.actions.every((item, index) => {
      const expected = index === 0
        ? { tool: "fs_list", args: "/memory" }
        : index === 1
          ? { tool: "fs_search", args: "quorum lease and discuss the findings" }
          : { tool: "fs_search", args: "quorum lease" };
      return item.dispatched.length === 1 &&
        item.dispatched[0].tool === expected.tool &&
        item.dispatched[0].args === expected.args;
    }),
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probe(browser, "baseline", baselineUrl));
  const candidate = summarize(await probe(browser, "candidate", candidateUrl));
  const gates = {
    baselineReproducesNoActionDispatchDefect:
      baseline.noActionFalseDispatches.length === baseline.noActionTotal,
    candidateSuppressesEveryNoActionDispatch:
      candidate.noActionSuppressed === candidate.noActionTotal,
    candidatePreservesEveryPositiveActionDispatch:
      candidate.actionDispatched === candidate.actionTotal &&
      candidate.actionToolAndArgumentSelectionCorrect,
    candidateHasNoBrowserPageErrors:
      candidate.pageErrors.length === 0,
    baselineHasNoBrowserPageErrors:
      baseline.pageErrors.length === 0
  };
  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app A/B through AgentCore.handleUser. The reasoning model is replaced with a deterministic Action block, and ToolForge.use is intercepted. Discussion-only prompts must suppress the generated action at the final dispatch boundary; explicit operational prompts must still dispatch.",
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  assert.ok(report.promotionEligible, "User-to-tool dispatch guard A/B gates failed");
} finally {
  await browser.close();
}
