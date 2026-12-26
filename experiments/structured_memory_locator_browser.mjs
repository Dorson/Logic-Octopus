import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const baselineUrl = process.env.LOCATOR_BASELINE_URL;
const candidateUrl = process.env.LOCATOR_CANDIDATE_URL;
const baselineSha = process.env.BASELINE_SHA || "unknown";
const candidateSha = process.env.CANDIDATE_SHA || "unknown";
const outputPath = process.env.LOCATOR_BROWSER_REPORT ||
  "artifacts/structured-memory-locator-browser.json";

if (!baselineUrl || !candidateUrl) {
  throw new Error("LOCATOR_BASELINE_URL and LOCATOR_CANDIDATE_URL are required.");
}

const turns = [
  "The obsidian anemometer measures airflow in knots.",
  "Where does it measure airflow?",
  "What does it measure?",
  "Who measures airflow in knots?",
  "The ventilation monitor detects airflow in the engine room.",
  "Where does ventilation monitor detect airflow?",
];

async function runBuild(label, url) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", error => pageErrors.push(String(error?.message || error)));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  const startedAt = Date.now();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(
      () => Boolean(
        window.Octopus?._booted === true &&
        typeof window.Octopus.handleUser === "function" &&
        document.getElementById("user-input") &&
        document.getElementById("btn-send")
      ),
      null,
      { timeout: 120_000 },
    );

    const bootPromiseState = await page.evaluate(async () => {
      const promise = window.Octopus?.bootPromise;
      if (!promise || typeof promise.then !== "function") return "not-exposed";
      return Promise.race([
        promise.then(() => "settled").catch(() => "rejected"),
        new Promise(resolve => setTimeout(() => resolve("timed-out"), 60_000)),
      ]);
    });

    const dialogueTurns = [];
    async function sendTurn(prompt, id) {
      const beforeCount = await page.locator("#dialogue-log .msg").count();
      await page.locator("#user-input").fill(prompt);
      await page.locator("#btn-send").click();

      await page.waitForFunction(
        value => {
          const messages = Array.from(document.querySelectorAll("#dialogue-log .msg"));
          let userIndex = -1;
          for (let index = messages.length - 1; index >= 0; index--) {
            const sender = messages[index].querySelector(".msg-sender")?.textContent?.trim();
            const body = messages[index].querySelector(".msg-body")?.textContent?.trim();
            if (sender === "USER" && body === value) {
              userIndex = index;
              break;
            }
          }
          if (userIndex < 0) return false;
          return messages.slice(userIndex + 1).some(message => {
            const sender = message.querySelector(".msg-sender")?.textContent?.trim();
            const body = message.querySelector(".msg-body")?.textContent?.trim();
            return sender && sender !== "USER" && Boolean(body);
          });
        },
        prompt,
        { timeout: 45_000 },
      );
      await page.waitForTimeout(300);

      const turn = await page.evaluate(({ prompt, id, beforeCount }) => {
        const messages = Array.from(document.querySelectorAll("#dialogue-log .msg")).map(element => ({
          sender: element.querySelector(".msg-sender")?.textContent?.trim() || "",
          text: element.querySelector(".msg-body")?.textContent?.trim() || "",
        }));
        let userIndex = -1;
        for (let index = messages.length - 1; index >= 0; index--) {
          if (messages[index].sender === "USER" && messages[index].text === prompt) {
            userIndex = index;
            break;
          }
        }
        const nextUser = messages.findIndex((message, index) =>
          index > userIndex && message.sender === "USER"
        );
        const end = nextUser < 0 ? messages.length : nextUser;
        const replies = userIndex >= 0
          ? messages.slice(userIndex + 1, end).filter(message => message.sender !== "USER")
          : [];
        return {
          id,
          prompt,
          beforeCount,
          afterCount: messages.length,
          replyText: replies.map(item => item.text).join("\n").trim(),
          replyCount: replies.length,
        };
      }, { prompt, id, beforeCount });

      if (!turn.replyCount) throw new Error(`No rendered reply for turn ${id}: ${prompt}`);
      dialogueTurns.push(turn);
      return turn.replyText;
    }

    async function snapshot() {
      return page.evaluate(() => {
        const agent = window.Octopus;
        const goalManager = agent?.metaprocess?.goalManager || agent?.goalManager;
        const subject = Array.from(agent?.graph?.nodes?.values?.() || []).find(node =>
          String(node.lbl || "").toLowerCase().trim() === "obsidian anemometer"
        );
        const structuredEdges = [];
        if (subject) {
          for (let index = 0; index < (subject.oIds || []).length; index++) {
            const relation = String(subject.oRels?.[index] || "").toLowerCase();
            if (
              relation === "measures" ||
              relation.startsWith("measures_unit:") ||
              relation.startsWith("measures_location:") ||
              relation.startsWith("measures_in:") ||
              relation.startsWith("not_")
            ) {
              const target = agent.graph.nodes.get(subject.oIds[index]);
              structuredEdges.push({
                relation,
                label: String(target?.lbl || subject.oNames?.[index] || "").toLowerCase(),
              });
            }
          }
        }
        return {
          structuredEdges,
          activeGoals: Array.isArray(goalManager?.goals) ? goalManager.goals.length : null,
          autoActCount: Number.isSafeInteger(agent?.autoActCount) ? agent.autoActCount : null,
          actionExecutions: Number.isSafeInteger(agent?.actionStream?.totalActionsExecuted)
            ? agent.actionStream.totalActionsExecuted
            : null,
        };
      });
    }

    const storedAcknowledgement = await sendTurn(turns[0], "unit-assertion");

    // Pause only the autonomous action scheduler during the measured question.
    // Wait for any already-started action to finish first, so a background tool
    // execution cannot be misattributed to the user's read-only recall turn.
    await page.waitForFunction(
      () => window.Octopus?.actionStream?._isExecutingStream === false,
      null,
      { timeout: 30_000 },
    );
    const pauseState = await page.evaluate(() => ({
      hadOwnValue: Object.prototype.hasOwnProperty.call(window, "isPaused"),
      value: window.isPaused,
    }));
    await page.evaluate(() => { window.isPaused = true; });

    let beforeWhere;
    let unitOnlyWhere;
    let afterWhere;
    let resolvedPronoun;
    try {
      beforeWhere = await snapshot();
      unitOnlyWhere = await sendTurn(turns[1], "unit-only-where");
      afterWhere = await snapshot();
      resolvedPronoun = await page.evaluate(() =>
        String(window.Octopus?.dialogue?.slots?.get("topic") ||
          window.Octopus?.dialogue?.slots?.get("subject") || "")
      );
    } finally {
      await page.evaluate(state => {
        if (state.hadOwnValue) window.isPaused = state.value;
        else delete window.isPaused;
      }, pauseState);
    }

    const unitRecall = await sendTurn(turns[2], "unit-recall");

    await page.waitForFunction(
      () => window.Octopus?.actionStream?._isExecutingStream === false,
      null,
      { timeout: 30_000 },
    );
    const subjectPauseState = await page.evaluate(() => ({
      hadOwnValue: Object.prototype.hasOwnProperty.call(window, "isPaused"),
      value: window.isPaused,
    }));
    await page.evaluate(() => { window.isPaused = true; });

    let subjectUnitRecall;
    let subjectRecallIndexDiagnostics;
    try {
      subjectUnitRecall = await sendTurn(turns[3], "subject-unit-recall");
      subjectRecallIndexDiagnostics = await page.evaluate(() => {
        const agent = window.Octopus;
        const metrics = agent?.knowledge?._reverseSubjectIndexMetrics;
        const graph = agent?.graph;
        return {
          metrics: metrics ? { ...metrics } : null,
          graphNodeCount: graph?.nodes?.size ?? null,
          relationVersion: graph?.relationVersion ?? null,
          cachedIndexAvailable: graph?._reverseTypedRelationIndexCache?.available === true,
          cachedIndexRelationVersion: graph?._reverseTypedRelationIndexCache?.relationVersion ?? null,
          cachedIndexCurrent:
            graph?._reverseTypedRelationIndexCache?.relationVersion === graph?.relationVersion,
        };
      });
    } finally {
      await page.evaluate(state => {
        if (state.hadOwnValue) window.isPaused = state.value;
        else delete window.isPaused;
      }, subjectPauseState);
    }

    const locationAcknowledgement = await sendTurn(turns[4], "location-assertion");
    const positiveLocation = await sendTurn(turns[5], "positive-location-where");

    return {
      label,
      url,
      bootTimeMs: Date.now() - startedAt,
      bootPromiseState,
      pageErrors,
      consoleErrors,
      turns: dialogueTurns,
      results: {
        storedAcknowledgement,
        unitOnlyWhere,
        unitRecall,
        subjectUnitRecall,
        subjectRecallIndexDiagnostics,
        locationAcknowledgement,
        positiveLocation,
        resolvedPronoun,
      },
      questionSideEffects: {
        beforeWhere,
        afterWhere,
        unchanged: JSON.stringify(beforeWhere) === JSON.stringify(afterWhere),
      },
    };
  } finally {
    await browser.close();
  }
}

const baseline = await runBuild("baseline", baselineUrl);
const candidate = await runBuild("candidate", candidateUrl);

const assertions = {
  bothBuildsRenderedAllSixTurns:
    baseline.turns.length === turns.length &&
    candidate.turns.length === turns.length &&
    baseline.turns.every(turn => turn.replyCount > 0) &&
    candidate.turns.every(turn => turn.replyCount > 0),
  candidateDoesNotAnswerWhereWithMeasurementUnit:
    /no physical location is recorded/i.test(candidate.results.unitOnlyWhere) &&
    !/knots/i.test(candidate.results.unitOnlyWhere),
  candidateStillRecallsTheMeasurementUnit:
    /knots/i.test(candidate.results.unitRecall),
  candidateFiltersSubjectRecallByTheRequestedTypedUnit:
    /obsidian anemometer/i.test(candidate.results.subjectUnitRecall) &&
    /knots/i.test(candidate.results.subjectUnitRecall),
  indexedSubjectRecallMatchesTheBaselineReply:
    candidate.results.subjectUnitRecall === baseline.results.subjectUnitRecall,
  candidateUsesTheReverseIndexForSubjectRecall:
    candidate.results.subjectRecallIndexDiagnostics.metrics?.lastMode === "reverse-index" &&
    candidate.results.subjectRecallIndexDiagnostics.cachedIndexAvailable === true &&
    candidate.results.subjectRecallIndexDiagnostics.cachedIndexCurrent === true,
  candidateIndexNarrowsTheLiveSourceScan:
    Number.isFinite(candidate.results.subjectRecallIndexDiagnostics.metrics?.lastCandidateSubjectCount) &&
    Number.isFinite(candidate.results.subjectRecallIndexDiagnostics.metrics?.lastSourceNodeCount) &&
    candidate.results.subjectRecallIndexDiagnostics.metrics.lastCandidateSubjectCount <
      candidate.results.subjectRecallIndexDiagnostics.metrics.lastSourceNodeCount,
  candidateAnswersWhereWithAnExplicitPhysicalLocation:
    /engine room/i.test(candidate.results.positiveLocation),
  candidateResolvesPronounToTheOriginalSubject:
    /obsidian anemometer/i.test(candidate.results.resolvedPronoun),
  whereQuestionDoesNotMutateCognitiveState:
    candidate.questionSideEffects.unchanged === true,
  noToolExecutionDuringQuestion:
    candidate.questionSideEffects.beforeWhere.actionExecutions ===
      candidate.questionSideEffects.afterWhere.actionExecutions,
  candidateHasNoBrowserPageErrors:
    candidate.pageErrors.length === 0,
  baselineAndCandidateHaveNoBrowserPageErrors:
    baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0,
};

const report = {
  generatedAt: new Date().toISOString(),
  baselineSha,
  candidateSha,
  mode: "pinned-production-builds-real-dialogue-ui",
  assertions,
  passed: Object.values(assertions).every(Boolean),
  baseline,
  candidate,
};

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  passed: report.passed,
  assertions,
  baselineResults: baseline.results,
  candidateResults: candidate.results,
  sideEffects: candidate.questionSideEffects,
  pageErrors: { baseline: baseline.pageErrors, candidate: candidate.pageErrors },
  consoleErrors: { baseline: baseline.consoleErrors, candidate: candidate.consoleErrors },
  outputPath,
}, null, 2));

assert.equal(report.passed, true, "Structured-memory typed-locator and subject-recall browser assertions failed.");
