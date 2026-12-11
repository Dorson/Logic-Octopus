import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const candidateRoot = process.cwd();
const baselineRoot = path.resolve(process.env.BASELINE_ROOT || "../Logic-Octopus-baseline");
const baselineSha = process.env.BASELINE_SHA || "a74140dcd0aa447bf69e7ecdb110693381b85e5b";
const reportPath = process.env.SELECTOR_AB_REPORT ||
  "artifacts/selector/validation-yield-browser-ab.json";
const samples = Math.max(7, Number(process.env.SELECTOR_AB_SAMPLES || 7));
const attempts = 20;
const harnessRelative = "experiments/__selector_yield_harness.html";
const harnessHtml = "<!doctype html><html><head><meta charset='utf-8'><title>Selector yield A/B</title></head><body>Ready</body></html>";

async function prepareRoot(root, expected) {
  const selectorPath = path.join(root, "src/cognition/AutonomousThoughtSelector.js");
  const source = await fs.readFile(selectorPath, "utf8");
  if (expected === "candidate") {
    if (
      source.includes("ucbRadius") ||
      !source.includes("const explorationBonus =") ||
      !source.includes("        explorationBonus +")
    ) {
      throw new Error("Candidate source does not declare and apply explorationBonus in composite scoring.");
    }
  }
  const file = path.join(root, harnessRelative);
  await fs.writeFile(file, harnessHtml);
  return file;
}

function startVite(root, port) {
  const viteCli = path.join(root, "node_modules/vite/bin/vite.js");
  const child = spawn(process.execPath, [
    viteCli, "--host", "127.0.0.1", "--port", String(port), "--strictPort"
  ], {
    cwd: root,
    stdio: "ignore",
    env: { ...process.env, NODE_ENV: "development" }
  });
  return { child, origin: "http://127.0.0.1:" + port };
}

async function waitForServer(server) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.child.exitCode !== null) {
      throw new Error("Vite exited with code " + server.child.exitCode + " at " + server.origin);
    }
    try {
      const response = await fetch(server.origin + "/" + harnessRelative);
      if (response.ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error("Vite server did not become ready at " + server.origin);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

async function probeBuild(browser, build, server, sample) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await page.goto(server.origin + "/" + harnessRelative, {
      waitUntil: "domcontentloaded",
      timeout: 60000
    });

    const metrics = await page.evaluate(async ({ build, sample, attempts }) => {
      const [
        { AutonomousThoughtSelector },
        { SDR }
      ] = await Promise.all([
        import("/src/cognition/AutonomousThoughtSelector.js"),
        import("/src/core/structs.js")
      ]);

      function createSelector() {
        const acceptedReceipts = new WeakSet();
        const agent = {
          graph: { nodes: new Map() },
          epistemicEvidenceLedger: {
            isValidationRecord: record => acceptedReceipts.has(record)
          }
        };
        return {
          selector: new AutonomousThoughtSelector(agent),
          acceptedReceipts
        };
      }

      function evaluatePair(selector) {
        const seed = "Investigate the unresolved tool-selection policy under uncertainty";
        const sdr = SDR.simHash(seed);
        try {
          const ranked = selector.evaluateCandidateInquiries([
            { seed, type: "UNVERIFIED_ATTEMPTS", sdr },
            { seed, type: "NEVER_ATTEMPTED", sdr }
          ]);
          return ranked.map(row => ({
            type: row.type,
            score: row.compositeScore,
            yield: row.verificationYield,
            validationSamples: row.validationSampleCount ?? null,
            explorationBonus: row.explorationBonus ?? null
          }));
        } finally {
          SDR.release(sdr);
        }
      }

      function findType(rows, type) {
        return rows.find(row => row.type === type) || null;
      }

      const harness = createSelector();
      const selector = harness.selector;
      const before = evaluatePair(selector);

      // Deliberately submit caller-claimed PROVEN outcomes without ledger receipts.
      // They must increase operational experience, but must not poison yield or UCB.
      for (let i = 0; i < attempts; i++) {
        const seed = "Unrelated unverified attempt " + i + " about a separate diagnostic topic";
        const sdr = SDR.simHash(seed);
        try {
          selector.recordInquiryOutcome({
            seed,
            concept: "separate diagnostic topic " + i,
            type: "UNVERIFIED_ATTEMPTS",
            sdr
          }, {
            verificationStatus: "PROVEN",
            evidenceGainActual: 0.95
          });
        } finally {
          SDR.release(sdr);
        }
      }

      const after = evaluatePair(selector);
      const attempted = findType(after, "UNVERIFIED_ATTEMPTS");
      const untouched = findType(after, "NEVER_ATTEMPTED");
      const afterRank = after.findIndex(row => row.type === "UNVERIFIED_ATTEMPTS");
      const beforeAttempt = findType(before, "UNVERIFIED_ATTEMPTS");
      const stat = selector.yieldByType.get("UNVERIFIED_ATTEMPTS");

      // Positive and negative controls ensure authenticated evidence still affects yield.
      function authenticatedYield(status) {
        const control = createSelector();
        const receipt = Object.freeze({
          validated: true,
          status,
          evidenceGain: 0.6
        });
        control.acceptedReceipts.add(receipt);
        const validationSeed = "Authenticated " + status + " validation sample";
        const validationSDR = SDR.simHash(validationSeed);
        try {
          control.selector.recordInquiryOutcome({
            seed: validationSeed,
            concept: "authenticated validation control",
            type: "AUTHENTICATED_CONTROL",
            sdr: validationSDR
          }, {
            verificationStatus: status,
            evidenceValidation: receipt
          });
        } finally {
          SDR.release(validationSDR);
        }

        const querySeed = "Evaluate the same fixed authenticated validation control";
        const querySDR = SDR.simHash(querySeed);
        try {
          const row = control.selector.evaluateCandidateInquiries([{
            seed: querySeed,
            type: "AUTHENTICATED_CONTROL",
            sdr: querySDR
          }])[0];
          const stat = control.selector.yieldByType.get("AUTHENTICATED_CONTROL");
          const wisdomStatus = control.selector.getWisdomStatus();
          const result = {
            status,
            verificationYield: row.verificationYield,
            validationSamples: row.validationSampleCount ?? null,
            explorationBonus: row.explorationBonus ?? null,
            validatedEvidenceCount: control.selector.validatedEvidenceCount,
            totalValidationSamples: wisdomStatus.totalValidationSamples ?? null,
            stat: stat ? {
              total: stat.total,
              unverified: stat.unverified,
              verified: stat.verified,
              revised: stat.revised,
              disproven: stat.disproven
            } : null
          };
          return result;
        } finally {
          SDR.release(querySDR);
          control.selector.destroy();
        }
      }

      const acceptedStatusControls = Object.fromEntries(
        ["PROVEN", "VERIFIED", "REVISED", "TENSION_RESOLVED", "DISPROVEN"]
          .map(status => [status, authenticatedYield(status)])
      );
      const positiveControl = acceptedStatusControls.PROVEN;
      const negativeControl = acceptedStatusControls.DISPROVEN;

      // The ledger receipt, not the caller's label, determines the scored class.
      function authenticatedMismatchedClaimControl() {
        const control = createSelector();
        const receipt = Object.freeze({
          validated: true,
          status: "DISPROVEN",
          evidenceGain: 0.3
        });
        control.acceptedReceipts.add(receipt);
        const seed = "Mismatched caller claim against authenticated DISPROVEN receipt";
        const sdr = SDR.simHash(seed);
        try {
          control.selector.recordInquiryOutcome({
            seed,
            concept: "authenticated status source precedence",
            type: "MISMATCHED_STATUS_CONTROL",
            sdr
          }, {
            verificationStatus: "PROVEN",
            evidenceValidation: receipt
          });
        } finally {
          SDR.release(sdr);
        }
        const history = control.selector.inquiryHistory.at(-1);
        const stat = control.selector.yieldByType.get("MISMATCHED_STATUS_CONTROL");
        const wisdomStatus = control.selector.getWisdomStatus();
        const result = {
          reportedStatus: history?.reportedStatus,
          authenticatedStatus: history?.status,
          evidenceValidated: history?.evidenceValidated,
          validatedEvidenceCount: control.selector.validatedEvidenceCount,
          totalValidationSamples: wisdomStatus.totalValidationSamples ?? null,
          globalVerifiedRate: wisdomStatus.globalVerifiedRate,
          stat: stat ? {
            total: stat.total,
            unverified: stat.unverified,
            verified: stat.verified,
            revised: stat.revised,
            disproven: stat.disproven
          } : null
        };
        control.selector.destroy();
        return result;
      }
      const mismatchedClaimControl = authenticatedMismatchedClaimControl();

      // A receipt can be authentic yet carry an unsupported outcome status.
      // It must remain experience-only and cannot inflate validated counts.
      function authenticatedUnsupportedStatus() {
        const control = createSelector();
        const receipt = Object.freeze({
          validated: true,
          status: "INTERNAL_SUPPORT",
          evidenceGain: 0.99
        });
        control.acceptedReceipts.add(receipt);
        const seed = "Unsupported internal-only assessment control";
        const sdr = SDR.simHash(seed);
        try {
          control.selector.recordInquiryOutcome({
            seed,
            concept: "unsupported internal-only assessment",
            type: "UNSUPPORTED_STATUS_CONTROL",
            sdr
          }, {
            verificationStatus: "PROVEN",
            evidenceValidation: receipt,
            coreUpdatesApplied: { logicCore: true }
          });
        } finally {
          SDR.release(sdr);
        }
        const stat = control.selector.yieldByType.get("UNSUPPORTED_STATUS_CONTROL");
        const wisdomStatus = control.selector.getWisdomStatus();
        const result = {
          validatedEvidenceCount: control.selector.validatedEvidenceCount,
          wisdomScore: control.selector.wisdomScore,
          experienceScore: control.selector.experienceScore,
          stat: stat ? {
            totalAttempts: stat.total,
            unverified: stat.unverified,
            verified: stat.verified,
            revised: stat.revised,
            disproven: stat.disproven
          } : null,
          wisdomStatus
        };
        control.selector.destroy();
        return result;
      }

      const unsupportedStatusControl = authenticatedUnsupportedStatus();

      // Batch repeated selector calls so the browser's timer resolution does
      // not collapse sub-millisecond per-call timings to zero.
      const measurementIterations = 1000;
      const measurementStarted = performance.now();
      for (let i = 0; i < measurementIterations; i++) evaluatePair(selector);
      const evaluationBatchMs = performance.now() - measurementStarted;
      const evaluationPerPairMs = evaluationBatchMs / measurementIterations;

      const output = {
        build,
        sample,
        attempts,
        before: {
          attemptedScore: beforeAttempt?.score ?? null,
          attemptedYield: beforeAttempt?.yield ?? null,
          rank: before.findIndex(row => row.type === "UNVERIFIED_ATTEMPTS")
        },
        after: {
          attemptedScore: attempted?.score ?? null,
          untouchedScore: untouched?.score ?? null,
          attemptedYield: attempted?.yield ?? null,
          untouchedYield: untouched?.yield ?? null,
          attemptedRank: afterRank,
          scoreGap: (attempted?.score ?? NaN) - (untouched?.score ?? NaN),
          validationSamples: attempted?.validationSamples ?? null,
          explorationBonus: attempted?.explorationBonus ?? null,
          expectedExplorationBonus: 0.8 * Math.sqrt(Math.log(10))
        },
        attemptedTypeStats: stat ? {
          totalAttempts: stat.total,
          unverifiedAttempts: stat.unverified,
          verified: stat.verified,
          revised: stat.revised,
          disproven: stat.disproven
        } : null,
        validatedEvidenceCount: selector.validatedEvidenceCount,
        wisdomScore: selector.wisdomScore,
        experienceScore: selector.experienceScore,
        globalVerifiedRate: selector.getWisdomStatus().globalVerifiedRate,
        totalInquiryAttempts: selector.getWisdomStatus().totalInquiryAttempts,
        totalValidationSamples: selector.getWisdomStatus().totalValidationSamples,
        positiveControl,
        negativeControl,
        acceptedStatusControls,
        mismatchedClaimControl,
        unsupportedStatusControl,
        measurementIterations,
        evaluationBatchMs,
        evaluationPerPairMs,
        finiteScores: after.every(row => Number.isFinite(row.score)),
        boundedMemory:
          selector.visitedSignatures.length <= selector.maxVisitedSignatures &&
          selector.inquiryHistory.length <= selector.maxInquiryHistory
      };

      selector.destroy();
      return output;
    }, { build, sample, attempts });

    return { ...metrics, pageErrors };
  } finally {
    await page.close();
  }
}

function summarize(rows) {
  const gaps = rows.map(row => row.after.scoreGap);
  const timings = rows.map(row => row.evaluationPerPairMs);
  const baselineAttemptRank = rows.filter(row => row.after.attemptedRank > 0).length;
  const candidateAttemptRank = rows.filter(row => row.after.attemptedRank === 0).length;
  const positiveWins = rows.filter(row =>
    row.positiveControl.verificationYield > 0.4
  ).length;
  const negativeBelowPrior = rows.filter(row =>
    row.negativeControl.verificationYield < 0.4
  ).length;
  const expectedBuckets = {
    PROVEN: "verified",
    VERIFIED: "verified",
    REVISED: "revised",
    TENSION_RESOLVED: "revised",
    DISPROVEN: "disproven"
  };
  const allSupportedStatusesCounted = rows.every(row =>
    Object.entries(expectedBuckets).every(([status, bucket]) => {
      const control = row.acceptedStatusControls?.[status];
      const stat = control?.stat;
      return control?.status === status &&
        control?.validationSamples === 1 &&
        control?.validatedEvidenceCount === 1 &&
        control?.totalValidationSamples === 1 &&
        stat?.total === 1 &&
        stat?.unverified === 0 &&
        stat?.[bucket] === 1 &&
        stat.verified + stat.revised + stat.disproven === 1;
    })
  );
  const receiptStatusOverridesCallerClaim = rows.every(row => {
    const control = row.mismatchedClaimControl;
    return control?.reportedStatus === "PROVEN" &&
      control?.authenticatedStatus === "DISPROVEN" &&
      control?.evidenceValidated === true &&
      control?.validatedEvidenceCount === 1 &&
      control?.totalValidationSamples === 1 &&
      control?.globalVerifiedRate === 0 &&
      control?.stat?.disproven === 1 &&
      control?.stat?.verified === 0;
  });
  const explorationBonusMatchesExpectedPrior = rows.every(row =>
    Number.isFinite(row.after.explorationBonus) &&
    Math.abs(row.after.explorationBonus - row.after.expectedExplorationBonus) < 1e-12
  );
  return {
    samples: rows.length,
    baselineAttemptRank,
    candidateAttemptRank,
    medianScoreGap: median(gaps),
    medianEvaluationPerPairMs: median(timings),
    medianEvaluationBatchMs: median(rows.map(row => row.evaluationBatchMs)),
    positiveControlWins: positiveWins,
    negativeControlBelowNeutralPrior: negativeBelowPrior,
    allSupportedStatusesCounted,
    receiptStatusOverridesCallerClaim,
    explorationBonusMatchesExpectedPrior,
    allScoresFinite: rows.every(row => row.finiteScores),
    boundedMemory: rows.every(row => row.boundedMemory),
    noBrowserPageErrors: rows.every(row => row.pageErrors.length === 0),
    raw: rows
  };
}

const temporaryFiles = [];
let baselineServer;
let candidateServer;
let browser;

try {
  temporaryFiles.push(await prepareRoot(baselineRoot, "baseline"));
  temporaryFiles.push(await prepareRoot(candidateRoot, "candidate"));
  baselineServer = startVite(baselineRoot, 4175);
  candidateServer = startVite(candidateRoot, 4176);
  await Promise.all([waitForServer(baselineServer), waitForServer(candidateServer)]);
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
  });

  const baselineRows = [];
  const candidateRows = [];
  for (let sample = 0; sample < samples; sample++) {
    const order = sample % 2 === 0
      ? [
          () => probeBuild(browser, "baseline", baselineServer, sample),
          () => probeBuild(browser, "candidate", candidateServer, sample)
        ]
      : [
          () => probeBuild(browser, "candidate", candidateServer, sample),
          () => probeBuild(browser, "baseline", baselineServer, sample)
        ];
    for (const run of order) {
      const result = await run();
      (result.build === "baseline" ? baselineRows : candidateRows).push(result);
    }
  }

  const baseline = summarize(baselineRows);
  const candidate = summarize(candidateRows);
  const gates = {
    baselineReproducesUnverifiedPenalty:
      baseline.baselineAttemptRank >= Math.ceil(samples * 0.85) &&
      baseline.medianScoreGap < -0.05,
    candidateDoesNotPenalizeUnverifiedWork:
      candidate.candidateAttemptRank >= Math.ceil(samples * 0.85) &&
      Math.abs(candidate.medianScoreGap) <= 0.005 &&
      candidate.raw.every(row =>
        row.after.validationSamples === 0 &&
        row.attemptedTypeStats?.totalAttempts === attempts &&
        row.attemptedTypeStats?.unverifiedAttempts === attempts &&
        row.attemptedTypeStats?.verified === 0 &&
        row.experienceScore === attempts &&
        row.validatedEvidenceCount === 0 &&
        row.wisdomScore === 0 &&
        row.globalVerifiedRate === 0.5 &&
        row.totalInquiryAttempts === attempts &&
        row.totalValidationSamples === 0 &&
        Number.isFinite(row.after.explorationBonus) &&
        Math.abs(row.after.explorationBonus - row.after.expectedExplorationBonus) < 1e-12 &&
        row.unsupportedStatusControl.experienceScore === 1 &&
        row.unsupportedStatusControl.validatedEvidenceCount === 0 &&
        row.unsupportedStatusControl.wisdomScore === 0 &&
        row.unsupportedStatusControl.stat?.unverified === 1 &&
        row.unsupportedStatusControl.stat?.verified === 0 &&
        row.unsupportedStatusControl.wisdomStatus.totalValidationSamples === 0
      ),
    authenticatedPositiveAndNegativeControls:
      candidate.positiveControlWins >= Math.ceil(samples * 0.85) &&
      candidate.negativeControlBelowNeutralPrior >= Math.ceil(samples * 0.85),
    allSupportedOutcomeStatusesCounted:
      candidate.allSupportedStatusesCounted,
    authenticatedReceiptOverridesCallerClaim:
      candidate.receiptStatusOverridesCallerClaim,
    explorationBonusFormulaMatchesInitialPrior:
      candidate.explorationBonusMatchesExpectedPrior,
    finiteScoresAndBoundedState:
      candidate.allScoresFinite && candidate.boundedMemory,
    noBrowserPageErrors:
      baseline.noBrowserPageErrors && candidate.noBrowserPageErrors
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baselineSha,
    candidateHead: process.env.CANDIDATE_SHA || process.env.GITHUB_SHA || "local-working-tree",
    design: "Paired Chromium A/B of the actual source AutonomousThoughtSelector; identical inquiry text and SDRs; twenty caller-claimed PROVEN outcomes without receipts; authenticated PROVEN, VERIFIED, REVISED, TENSION_RESOLVED and DISPROVEN controls; a mismatched caller-claim/receipt-status control; unsupported-status control; sequential alternating build order.",
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: {
      attemptedRankLost: baseline.baselineAttemptRank + "/" + samples,
      medianScoreGap: baseline.medianScoreGap
    },
    candidate: {
      attemptedRankPreserved: candidate.candidateAttemptRank + "/" + samples,
      medianScoreGap: candidate.medianScoreGap,
      medianEvaluationMs: candidate.medianEvaluationPerPairMs
    },
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[selector-validation-yield-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  for (const server of [baselineServer, candidateServer]) {
    if (server?.child && server.child.exitCode === null) {
      server.child.kill("SIGTERM");
    }
  }
  for (const file of temporaryFiles) {
    await fs.rm(file, { force: true }).catch(() => {});
  }
}
