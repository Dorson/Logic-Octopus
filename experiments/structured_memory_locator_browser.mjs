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
  "Who measures airflow in knots?",
  "The ventilation monitor detects airflow in the engine room.",
  "Where does ventilation monitor detect airflow?",
  "Who detects airflow in the engine room?",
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
      const startedAt = Date.now();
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

      turn.elapsedMs = Date.now() - startedAt;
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

    // Freeze only autonomous scheduling for this controlled dialogue run.
    // User turns and the real KnowledgeManager answer path remain active.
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

    let storedAcknowledgement;
    let beforeWhere;
    let unitOnlyWhere;
    let afterWhere;
    let resolvedPronoun;
    let unitRecall;
    let subjectUnitRecall;
    let reverseIndexAfterFirstSubjectQuery;
    let repeatedSubjectUnitRecall;
    let reverseIndexAfterCacheHit;
    let locationAcknowledgement;
    let reverseIndexAfterRelationMutation;
    let positiveLocation;
    let subjectLocationRecall;
    let reverseIndexAfterRebuild;
    try {
      storedAcknowledgement = await sendTurn(turns[0], "unit-assertion");
      beforeWhere = await snapshot();
      unitOnlyWhere = await sendTurn(turns[1], "unit-only-where");
      afterWhere = await snapshot();
      resolvedPronoun = await page.evaluate(() =>
        String(window.Octopus?.dialogue?.slots?.get("topic") ||
          window.Octopus?.dialogue?.slots?.get("subject") || "")
      );

      unitRecall = await sendTurn(turns[2], "unit-recall");
      subjectUnitRecall = await sendTurn(turns[3], "subject-unit-recall");
      reverseIndexAfterFirstSubjectQuery = await page.evaluate(() =>
        window.Octopus?.knowledge?.getReverseSubjectIndexDiagnostics?.() || null
      );

      repeatedSubjectUnitRecall = await sendTurn(turns[4], "subject-unit-recall-repeat");
      reverseIndexAfterCacheHit = await page.evaluate(() =>
        window.Octopus?.knowledge?.getReverseSubjectIndexDiagnostics?.() || null
      );

      locationAcknowledgement = await sendTurn(turns[5], "location-assertion");
      reverseIndexAfterRelationMutation = await page.evaluate(() =>
        window.Octopus?.knowledge?.getReverseSubjectIndexDiagnostics?.() || null
      );
      positiveLocation = await sendTurn(turns[6], "positive-location-where");
      subjectLocationRecall = await sendTurn(turns[7], "subject-location-recall");
      reverseIndexAfterRebuild = await page.evaluate(() =>
        window.Octopus?.knowledge?.getReverseSubjectIndexDiagnostics?.() || null
      );
    } finally {
      await page.evaluate(state => {
        if (state.hadOwnValue) window.isPaused = state.value;
        else delete window.isPaused;
      }, pauseState);
    }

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
        repeatedSubjectUnitRecall,
        locationAcknowledgement,
        positiveLocation,
        subjectLocationRecall,
        resolvedPronoun,
      },
      reverseIndex: {
        afterFirstSubjectQuery: reverseIndexAfterFirstSubjectQuery,
        afterCacheHit: reverseIndexAfterCacheHit,
        afterRelationMutation: reverseIndexAfterRelationMutation,
        afterRebuild: reverseIndexAfterRebuild,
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
  bothBuildsRenderedAllEightTurns:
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
  baselineAndCandidateSubjectUnitAnswersMatch:
    baseline.results.subjectUnitRecall === candidate.results.subjectUnitRecall &&
    candidate.results.subjectUnitRecall === candidate.results.repeatedSubjectUnitRecall,
  candidateAnswersWhereWithAnExplicitPhysicalLocation:
    /engine room/i.test(candidate.results.positiveLocation),
  candidateSubjectRecallSeesTheNewPhysicalLocationAssertion:
    /ventilation monitor/i.test(candidate.results.subjectLocationRecall) &&
    /engine room/i.test(candidate.results.subjectLocationRecall),
  candidateResolvesPronounToTheOriginalSubject:
    /obsidian anemometer/i.test(candidate.results.resolvedPronoun),
  reverseSubjectIndexBuildsLazilyOnFirstSubjectRecall:
    candidate.reverseIndex.afterFirstSubjectQuery?.buildCount === 1 &&
    candidate.reverseIndex.afterFirstSubjectQuery?.current === true &&
    candidate.reverseIndex.afterFirstSubjectQuery?.lastQueryCandidateCount > 0,
  repeatedSubjectRecallReusesTheExistingIndex:
    candidate.reverseIndex.afterCacheHit?.buildCount === 1 &&
    candidate.reverseIndex.afterCacheHit?.cacheHitCount >= 1,
  relationMutationMarksTheOldSnapshotStale:
    candidate.reverseIndex.afterRelationMutation?.current === false &&
    candidate.reverseIndex.afterRelationMutation?.relationVersion >
      candidate.reverseIndex.afterRelationMutation?.indexedRelationVersion,
  theNextSubjectRecallRebuildsAndUsesTheFreshSnapshot:
    candidate.reverseIndex.afterRebuild?.buildCount === 2 &&
    candidate.reverseIndex.afterRebuild?.lastQueryUsedCurrentIndex === true &&
    candidate.reverseIndex.afterRebuild?.lastQueryIndexVersion ===
      candidate.reverseIndex.afterRebuild?.indexedRelationVersion &&
    candidate.reverseIndex.afterRebuild?.indexedRelationVersion >
      candidate.reverseIndex.afterRelationMutation?.indexedRelationVersion &&
    candidate.reverseIndex.afterRebuild?.relationVersion >=
      candidate.reverseIndex.afterRebuild?.indexedRelationVersion,
  reverseIndexNarrowsCandidatesAndMeasuresItsBuild:
    Number.isFinite(candidate.reverseIndex.afterRebuild?.buildDurationMs) &&
    candidate.reverseIndex.afterRebuild?.lastQueryGraphNodeCount > 0 &&
    candidate.reverseIndex.afterRebuild?.lastQueryCandidateCount <
      candidate.reverseIndex.afterRebuild?.lastQueryGraphNodeCount &&
    candidate.reverseIndex.afterRebuild?.lastQueryCandidateRatio < 0.25 &&
    (
      candidate.reverseIndex.afterRebuild?.heapDeltaBytes === null ||
      Number.isFinite(candidate.reverseIndex.afterRebuild?.heapDeltaBytes)
    ) &&
    ["unavailable", "no-net-change-observed", "sampled-net-delta"].includes(
      candidate.reverseIndex.afterRebuild?.heapMeasurementStatus
    ) &&
    (
      candidate.reverseIndex.afterRebuild?.heapMeasurementStatus !== "no-net-change-observed" ||
      (
        candidate.reverseIndex.afterRebuild?.heapUsedBeforeBytes ===
          candidate.reverseIndex.afterRebuild?.heapUsedAfterBytes &&
        candidate.reverseIndex.afterRebuild?.heapDeltaBytes === 0
      )
    ),
  baselineAndCandidateNewSubjectAnswerMatch:
    baseline.results.subjectLocationRecall === candidate.results.subjectLocationRecall &&
    baseline.results.subjectUnitRecall === candidate.results.subjectUnitRecall &&
    baseline.results.repeatedSubjectUnitRecall === candidate.results.repeatedSubjectUnitRecall,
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

assert.equal(report.passed, true, "Structured-memory typed-locator, subject-recall and reverse-index lifecycle browser assertions failed.");
