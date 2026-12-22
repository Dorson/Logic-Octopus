#!/usr/bin/env node
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const baselineDir = path.resolve(process.env.BASELINE_DIR || path.join(root, "baseline"));
const candidateDir = path.resolve(process.env.CANDIDATE_DIR || path.join(root, "candidate"));
const baselineSha = String(process.env.BASELINE_SHA || "");
const candidateSha = String(process.env.CANDIDATE_SHA || "");
const timeoutMs = Number(process.env.SELECTOR_LIVE_TASK_TIMEOUT_MS || 120_000);
const reportPath = path.join(root, "artifacts/selector-live-task/production-ab.json");
const taskPrompt = "[TEST] alpha logistics pipeline: establish staged deployment, observability, rollback guardrails and canary evaluation";
const internalPrompt = "[TEST] internal goal: investigate unrelated peer gossip about interstellar algae";
const browserErrors = [];
const sessionReports = [];
const serverLogs = { baseline: "", candidate: "" };
const servers = { baseline: null, candidate: null };

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function appendBounded(target, value, limit = 12_000) {
  if (target.length < limit) target += String(value).slice(0, limit - target.length);
  return target;
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function probe(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1_500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForServer(url, child, logs, timeout = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (child.exitCode !== null) {
      throw new Error("Vite preview exited before becoming ready: " + logs());
    }
    if (await probe(url)) return;
    await delay(500);
  }
  throw new Error("Timed out waiting for preview " + url + ": " + logs());
}

async function startPreview(arm, directory, port) {
  const child = spawn(
    "npm",
    ["run", "preview", "--", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: directory, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout?.on("data", chunk => {
    serverLogs[arm] = appendBounded(serverLogs[arm], chunk.toString());
  });
  child.stderr?.on("data", chunk => {
    serverLogs[arm] = appendBounded(serverLogs[arm], chunk.toString());
  });
  child.on("error", error => {
    serverLogs[arm] = appendBounded(serverLogs[arm], error?.stack || error);
  });
  const url = "http://127.0.0.1:" + port + "/";
  await waitForServer(url, child, () => serverLogs[arm]);
  return { arm, port, url, child };
}

async function stopPreview(server) {
  if (!server?.child?.pid) return;
  try {
    process.kill(-server.child.pid, "SIGTERM");
  } catch {}
  const started = Date.now();
  while (Date.now() - started < 20_000) {
    if (!(await probe(server.url))) return;
    await delay(250);
  }
  try {
    process.kill(-server.child.pid, "SIGKILL");
  } catch {}
  await delay(500);
  if (await probe(server.url)) {
    throw new Error("Preview port did not release: " + server.url);
  }
}

async function stopAllPreviews() {
  await Promise.all([
    stopPreview(servers.baseline),
    stopPreview(servers.candidate),
  ]);
  servers.baseline = null;
  servers.candidate = null;
}

async function runArm(browser, arm, url, trialId) {
  const pageErrors = [];
  const consoleErrors = [];
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "block",
  });
  try {
    await context.addInitScript(() => {
      try { localStorage.setItem("enableSwarm", "false"); } catch {}
      window.isPaused = true;
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    page.on("pageerror", error => pageErrors.push(error?.stack || error?.message || String(error)));
    page.on("console", message => {
      if (message.type() !== "error") return;
      const value = message.text();
      if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) consoleErrors.push(value);
    });

    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90_000 });
    assert(response?.ok(), arm + " production preview returned HTTP " + (response?.status() ?? "no response"));
    await page.waitForFunction(
      () => Boolean(
        window.Octopus &&
        window.Octopus._booted === true &&
        typeof window.Octopus.handleUser === "function" &&
        window.Octopus.thoughtSelector &&
        window.Octopus.userTaskLedger
      ),
      null,
      { timeout: 120_000 },
    );

    const result = await page.evaluate(async ({ prompt, internalPrompt, trialId }) => {
      const agent = window.Octopus;
      agent._metabolicPaused = true;
      const goalManager = agent.metaprocess?.goalManager || agent.goalManager;
      const ledger = agent.userTaskLedger;
      const selector = agent.thoughtSelector;
      if (!goalManager || !ledger || !selector) {
        throw new Error("Booted AgentCore is missing GoalManager, UserTaskLedger, or selector");
      }
      goalManager.requestSave = () => {};
      // Fresh browser storage is isolated per arm. Clear any boot-created goals so
      // the active-goal conflict below is fully controlled and repeatable.
      goalManager.goals.length = 0;
      ledger.sweep(goalManager.goals);

      // Keep task ingress, queueing, ticket issuance, ReasoningEngine HTN adoption,
      // GoalManager admission, UserTaskLedger, and selector production code real.
      // Only optional language/planner/tool side effects are deterministic adapters.
      agent.reply = async () => {};
      agent.executeActions = async () => [];
      agent.ingest = () => {};
      if (agent.knowledge) agent.knowledge.ingest = () => {};
      if (agent.episodicMemory) agent.episodicMemory.recordInternalState = () => {};
      if (agent.swarm) {
        agent.swarm.broadcastGoal = () => {};
      } else {
        agent.swarm = { _gossipHistory: [] };
      }
      agent.swarm._gossipHistory = ["peer gossip about unrelated interstellar algae"];
      if (agent.actionStream) agent.actionStream.groundGoalToAction = () => null;
      if (agent.cognition) agent.cognition.interplayEngine = null;

      if (agent.dialogue) {
        agent.dialogue.getComprehensiveGoal = text => text;
        agent.dialogue.classifySpeechAct = () => "DIRECTIVE";
      }
      if (agent.compassion) {
        agent.compassion.updateUserModel = () => {};
        agent.compassion.getToMContext = () => "";
        agent.compassion.suggestCooperation = () => null;
      }
      if (agent.reasoning?.handleConversation) {
        agent.reasoning.handleConversation = async () => null;
      }
      if (agent.reasoning?.metacognitiveEngine) {
        agent.reasoning.metacognitiveEngine.shouldForageForInfo = () => false;
      }
      if (agent.reasoning?.activeInference) {
        agent.reasoning.activeInference.observe = () => ({});
      }
      if (agent.reasoning?.theoryOfMindEngine) {
        agent.reasoning.theoryOfMindEngine.needsExplanation = () => false;
      }
      if (!agent.reasoning?.htnEngine) throw new Error("Real ReasoningEngine HTN module unavailable");
      agent.reasoning.htnEngine.isComplexGoal = () => true;
      agent.reasoning.htnEngine.executePlan = async text => "CONTROLLED_TEST_PLAN: " + text;

      const ingressResult = await agent.handleUser(prompt);
      if (typeof ingressResult !== "string" || !ingressResult.startsWith("CONTROLLED_TEST_PLAN:")) {
        throw new Error("Real AgentCore user ingress did not complete through the HTN adoption path");
      }

      const taskGoals = goalManager.goals.filter(goal =>
        goal && goal.isExplicitUserTask === true &&
        ledger.getTaskProvenanceForGoal(goal, goalManager.goals).taskIds.length > 0
      );
      const taskGoal = taskGoals.find(goal => String(goal.desc || "").includes("alpha logistics pipeline"));
      if (!taskGoal) throw new Error("No live ledger-authenticated task goal was adopted from real user ingress");
      const taskProvenance = ledger.getTaskProvenanceForGoal(taskGoal, goalManager.goals);

      const internalGoalId = await goalManager.addGoal(
        internalPrompt, 2.0, null, null, null, "internal_curiosity_gap", "OPEN_MINDED"
      );
      const internalGoal = goalManager.goals.find(goal => goal.id === internalGoalId);
      if (!internalGoal) throw new Error("Failed to add the higher-priority internal-goal control");
      const currentGoal = goalManager.getCurrentGoal();
      if (currentGoal?.id !== internalGoal.id) {
        throw new Error("Internal-goal conflict control did not become GoalManager current goal");
      }

      // Remove only stochastic temporal-gap candidate generation. Graph, dialogue,
      // task ingress and ordinary selector scoring remain live on both exact builds.
      if (selector.temporalEngine) {
        selector.temporalEngine.detectEpistemicBoundaryGaps = () => [];
      }
      const previousOutputParams = {
        suggestedNextInquiries: [{
          seed: taskGoal.desc,
          concept: taskGoal.desc,
          type: "EMPIRICAL_GROUNDING"
        }],
        unresolvedFrontiers: []
      };

      let evaluatedRows = [];
      const originalEvaluate = selector.evaluateCandidateInquiries.bind(selector);
      selector.evaluateCandidateInquiries = function(candidates, contextSDR) {
        // The selector stores trusted provenance against the original generated
        // candidate object in a private WeakMap. Capture it before evaluation
        // creates scored row copies, then correlate by the unique candidate seed.
        const provenanceBySeed = new Map(
          candidates.map(candidate => [
            String(candidate?.seed || candidate?.concept || candidate?.text || "").trim(),
            selector.getCandidateProvenance(candidate),
          ])
        );
        const rows = originalEvaluate(candidates, contextSDR);
        evaluatedRows = rows.map(row => {
          const provenance = provenanceBySeed.get(String(row.seed || "").trim()) || null;
          let semanticTaskSimilarity = null;
          try {
            semanticTaskSimilarity = taskGoal.sdr?.cosine?.(row.sdr) ?? null;
          } catch {}
          return {
            seed: String(row.seed || "").slice(0, 240),
            source: provenance?.source || null,
            producer: provenance?.producer || null,
            taskId: provenance?.taskId ?? null,
            taskIds: provenance?.taskIds || [],
            goalAlignment: Number.isFinite(row.goalAlignment) ? Number(row.goalAlignment.toFixed(4)) : null,
            taskContextAlignment: Number.isFinite(row.taskContextAlignment)
              ? Number(row.taskContextAlignment.toFixed(4))
              : null,
            semanticTaskSimilarity: Number.isFinite(semanticTaskSimilarity)
              ? Number(semanticTaskSimilarity.toFixed(4))
              : null,
            score: Number.isFinite(row.compositeScore) ? Number(row.compositeScore.toFixed(4)) : null,
            expectedEvidenceGain: Number.isFinite(row.expectedEvidenceGain)
              ? Number(row.expectedEvidenceGain.toFixed(4))
              : null,
            epistemicUncertainty: Number.isFinite(row.epistemicUncertainty)
              ? Number(row.epistemicUncertainty.toFixed(4))
              : null,
          };
        });
        return rows;
      };

      const selection = selector.selectNextInquiry({ previousOutputParams });
      const topRankedRow = evaluatedRows.find(row => row.seed === selection.inquiry?.rawSeed) ||
        evaluatedRows[0] || null;
      const selectedRow = selection.hasUsefulWork ? topRankedRow : null;
      const taskContinuationRow = evaluatedRows.find(row => row.producer === "LIVE_USER_TASK") || null;
      const taskRelatedSuggestionRow = evaluatedRows.find(row =>
        row.producer === "PREVIOUS_OUTPUT_SUGGESTION" &&
        row.semanticTaskSimilarity !== null &&
        row.semanticTaskSimilarity >= 0.80
      ) || null;
      const topRankedCandidateIsTaskRelated = Boolean(
        topRankedRow &&
        topRankedRow.semanticTaskSimilarity !== null &&
        topRankedRow.semanticTaskSimilarity >= 0.80
      );
      const taskRelatedSelected = Boolean(
        selection.hasUsefulWork &&
        selectedRow &&
        selectedRow.semanticTaskSimilarity !== null &&
        selectedRow.semanticTaskSimilarity >= 0.80
      );

      return {
        trialId,
        ingressResult: String(ingressResult).slice(0, 240),
        taskGoal: {
          id: taskGoal.id,
          description: taskGoal.desc,
          priority: taskGoal.priority,
          taskId: taskProvenance.taskId,
          taskIds: taskProvenance.taskIds,
        },
        currentGoal: {
          id: currentGoal.id,
          description: currentGoal.desc,
          priority: currentGoal.priority,
          explicitUserTask: currentGoal.isExplicitUserTask === true,
        },
        taskContinuationCandidate: taskContinuationRow,
        taskRelatedThoughtCandidate: taskRelatedSuggestionRow,
        selected: selectedRow,
        topRankedCandidate: topRankedRow,
        selection: {
          hasUsefulWork: selection.hasUsefulWork,
          reason: selection.reason,
          topScore: Number.isFinite(selection.topScore) ? Number(selection.topScore.toFixed(4)) : null,
        },
        topRankedCandidateIsTaskRelated,
        taskRelatedSelected,
        evaluatedTopFive: evaluatedRows.slice(0, 5),
        taskContextAvailable: taskGoals.length > 0,
        existingGoalCountBeforeReset: 0,
        errors: [],
      };
    }, { prompt: taskPrompt, internalPrompt, trialId });

    return {
      arm,
      port: new URL(url).port,
      trialId,
      ...result,
      pageErrors,
      consoleErrors,
      status: pageErrors.length === 0 && consoleErrors.length === 0 ? "PASS" : "FAIL",
    };
  } catch (error) {
    return {
      arm,
      port: new URL(url).port,
      trialId,
      status: "FAIL",
      failures: [error?.stack || error?.message || String(error)],
      pageErrors,
      consoleErrors,
    };
  } finally {
    await context.close().catch(() => {});
  }
}

async function runPair(browser, pair, order) {
  const results = [];
  for (const arm of order) {
    const server = servers[arm];
    if (!server) throw new Error("Missing " + arm + " preview server for pair " + pair);
    const result = await runArm(browser, arm, server.url, "pair-" + pair + "-" + arm);
    sessionReports.push(result);
    results.push(result);
  }
  return results;
}

async function main() {
  assert(/^[0-9a-f]{40}$/.test(baselineSha), "BASELINE_SHA must be a full immutable commit SHA");
  assert(/^[0-9a-f]{40}$/.test(candidateSha), "CANDIDATE_SHA must be a full immutable commit SHA");
  assert(baselineSha !== candidateSha, "Baseline and candidate SHAs must differ");
  assert((await fs.stat(path.join(baselineDir, "dist/index.html"))).isFile(), "Baseline production build is missing");
  assert((await fs.stat(path.join(candidateDir, "dist/index.html"))).isFile(), "Candidate production build is missing");

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  let status = "FAIL";
  try {
    servers.baseline = await startPreview("baseline", baselineDir, 4173);
    servers.candidate = await startPreview("candidate", candidateDir, 4174);

    await runPair(browser, 1, ["baseline", "candidate"]);
    await runPair(browser, 2, ["candidate", "baseline"]);

    await stopAllPreviews();
    servers.candidate = await startPreview("candidate", candidateDir, 4173);
    servers.baseline = await startPreview("baseline", baselineDir, 4174);

    await runPair(browser, 3, ["candidate", "baseline"]);
    await runPair(browser, 4, ["baseline", "candidate"]);

    const summarize = arm => {
      const rows = sessionReports.filter(item => item.arm === arm);
      const successes = rows.filter(item => item.status === "PASS");
      const ingressOk = successes.filter(item =>
        item.taskGoal?.taskIds?.length > 0 &&
        item.currentGoal?.explicitUserTask === false &&
        item.currentGoal?.description?.includes("internal goal")
      ).length;
      const taskRelatedSelections = successes.filter(item => item.taskRelatedSelected).length;
      const continuationCandidates = successes.filter(item => item.taskContinuationCandidate).length;
      const taskFits = successes
        .map(item => item.taskContinuationCandidate?.taskContextAlignment)
        .filter(Number.isFinite);
      return {
        sessions: rows.length,
        passedSessions: successes.length,
        ingressAndInternalGoalControlsPassed: ingressOk,
        taskContinuationCandidatePresent: continuationCandidates,
        taskRelatedSelectionCount: taskRelatedSelections,
        taskRelatedSelectionRate: successes.length
          ? Number((taskRelatedSelections / successes.length).toFixed(3))
          : null,
        meanTaskContextAlignment: taskFits.length
          ? Number((taskFits.reduce((sum, value) => sum + value, 0) / taskFits.length).toFixed(4))
          : null,
      };
    };

    const baseline = summarize("baseline");
    const candidate = summarize("candidate");
    const noBrowserErrors = sessionReports.every(item =>
      item.status === "PASS" &&
      (item.pageErrors || []).length === 0 &&
      (item.consoleErrors || []).length === 0
    );
    const controlledIngress = baseline.ingressAndInternalGoalControlsPassed === 4 &&
      candidate.ingressAndInternalGoalControlsPassed === 4;
    const candidateImprovesTaskSelection = Number.isFinite(candidate.taskRelatedSelectionRate) &&
      Number.isFinite(baseline.taskRelatedSelectionRate) &&
      candidate.taskRelatedSelectionRate > baseline.taskRelatedSelectionRate;
    status = noBrowserErrors && controlledIngress && candidateImprovesTaskSelection
      ? "PASS"
      : "INCONCLUSIVE";

    const report = {
      status,
      design: "Four matched production-build pairs, eight fresh Chromium contexts, real AgentCore.handleUser queue/ticket and ReasoningEngine HTN adoption with deterministic planner/tool adapters; high-priority internal goal; real selector.selectNextInquiry; both builds occupy both ports twice.",
      baselineSha,
      candidateSha,
      prompt: taskPrompt,
      internalGoal: internalPrompt,
      environment: {
        node: process.version,
        platform: process.platform,
        architecture: process.arch,
        browser: await browser.version(),
      },
      noBrowserErrors,
      controlledIngress,
      candidateImprovesTaskSelection,
      summary: { baseline, candidate },
      sessions: sessionReports,
      previewLogs: serverLogs,
      limitations: [
        "HTN planning output and external action side effects are deterministic test adapters; AgentCore queue, task ticket issuance, ReasoningEngine adoption path, GoalManager, UserTaskLedger and selector are real production-build modules.",
        "The selector winner is measured immediately after one explicit user task and one higher-priority internal goal; this is a targeted task-context scenario, not a long-horizon cognition-quality or factual-accuracy claim.",
        "A PASS means task-relevant selector choice improved in this controlled scenario without browser/integration failures; it does not by itself establish general cognitive improvement."
      ],
      generatedAt: new Date().toISOString(),
    };

    await fs.mkdir(path.dirname(reportPath), { recursive: true });
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    if (status !== "PASS") process.exitCode = 1;
  } finally {
    await stopAllPreviews().catch(error => {
      process.stderr.write("Preview cleanup error: " + (error?.stack || error) + "\n");
      process.exitCode = 1;
    });
    await browser.close().catch(() => {});
  }
}

main().catch(async error => {
  const report = {
    status: "FAIL",
    baselineSha,
    candidateSha,
    failures: [error?.stack || error?.message || String(error)],
    previewLogs: serverLogs,
    sessions: sessionReports,
    generatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(reportPath), { recursive: true }).catch(() => {});
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + "\n").catch(() => {});
  process.stderr.write(JSON.stringify(report, null, 2) + "\n");
  process.exitCode = 1;
});
