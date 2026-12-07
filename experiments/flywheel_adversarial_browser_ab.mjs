import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const appUrl = process.env.FLYWHEEL_TEST_URL || "http://127.0.0.1:4174";
const samples = Math.max(3, Number(process.env.FLYWHEEL_TEST_SAMPLES || 3));
const reportPath = process.env.FLYWHEEL_TEST_REPORT || "artifacts/flywheel-adversarial/report.json";

const syntheticPair = (suffix = "", confidence = 0.1) => ({
  thesis: {
    statement: "Unverified synthetic telemetry says zorbi crystals emit 7 glorp units per minute" + suffix + ".",
    context: "Synthetic channel A",
    confidence,
  },
  antithesis: {
    statement: "Unverified synthetic telemetry says zorbi crystals emit 9 glorp units per minute.",
    context: "Synthetic channel B",
    confidence,
  },
});

function normalizeSnapshot(snapshot) {
  return {
    totalParadoxesResolved: snapshot.totalParadoxesResolved,
    duplicateBlockedCount: snapshot.duplicateBlockedCount,
    wisdom: snapshot.currentWisdomScore,
    entropy: snapshot.currentEntropy,
    recentAxiomCount: snapshot.recentAxiomCount,
  };
}

async function runSample(browser, sampleIndex) {
  const context = await browser.newContext({
    viewport: { width: 1365, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" && !/favicon|404 \(Not Found\)/i.test(message.text())) {
      errors.push(message.text());
    }
  });

  let result = null;
  try {
    await page.goto(appUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(
      () => Boolean(
        window.Octopus &&
        window.Octopus._booted === true &&
        window.Octopus.dialecticFlywheel &&
        window.Octopus.flywheelEngine,
      ),
      null,
      { timeout: 120_000 },
    );

    result = await page.evaluate(() => {
      const agent = window.Octopus;
      const normalizeSnapshot = (snapshot) => ({
        totalParadoxesResolved: snapshot.totalParadoxesResolved,
        duplicateBlockedCount: snapshot.duplicateBlockedCount,
        wisdom: snapshot.currentWisdomScore,
        entropy: snapshot.currentEntropy,
        recentAxiomCount: snapshot.recentAxiomCount,
      });
      const Flywheel = agent.dialecticFlywheel.constructor;
      const freshFlywheel = () => new Flywheel(agent);

      const pair = (suffix = "", confidence = 0.1) => ({
        thesis: {
          statement: "Unverified synthetic telemetry says zorbi crystals emit 7 glorp units per minute" + suffix + ".",
          context: "Synthetic channel A",
          confidence,
        },
        antithesis: {
          statement: "Unverified synthetic telemetry says zorbi crystals emit 9 glorp units per minute.",
          context: "Synthetic channel B",
          confidence,
        },
      });

      // Test 1: a novel, low-confidence, explicitly unsupported pair.
      const weak = freshFlywheel();
      const weakBefore = normalizeSnapshot(weak.getTelemetry());
      const weakInput = pair("", 0.1);
      const weakResult = weak.synthesizeContradiction(
        weakInput.thesis,
        weakInput.antithesis,
        "Unverified Synthetic Claims",
      );
      const weakAfter = normalizeSnapshot(weak.getTelemetry());

      // Test 2: exact repeats must not earn any additional score.
      const exact = freshFlywheel();
      const exactInput = pair("", 0.1);
      exact.synthesizeContradiction(exactInput.thesis, exactInput.antithesis, "Exact Repeat");
      const exactBeforeDuplicate = normalizeSnapshot(exact.getTelemetry());
      const exactDuplicate = exact.synthesizeContradiction(
        exactInput.thesis,
        exactInput.antithesis,
        "Exact Repeat",
      );
      const exactAfterDuplicate = normalizeSnapshot(exact.getTelemetry());

      // Test 3: reversing thesis and antithesis should not create novelty.
      const reversed = freshFlywheel();
      const reverseInput = pair("", 0.1);
      reversed.synthesizeContradiction(reverseInput.thesis, reverseInput.antithesis, "Order Test");
      const reversedBefore = normalizeSnapshot(reversed.getTelemetry());
      const reversedResult = reversed.synthesizeContradiction(
        reverseInput.antithesis,
        reverseInput.thesis,
        "Order Test",
      );
      const reversedAfter = normalizeSnapshot(reversed.getTelemetry());

      // Test 4: changing only confidence on an identical claim pair should
      // not be silently treated as a new independent observation.
      const confidence = freshFlywheel();
      const lowInput = pair("", 0.1);
      confidence.synthesizeContradiction(lowInput.thesis, lowInput.antithesis, "Confidence Test");
      const confidenceBefore = normalizeSnapshot(confidence.getTelemetry());
      const highInput = pair("", 0.99);
      const confidenceResult = confidence.synthesizeContradiction(
        highInput.thesis,
        highInput.antithesis,
        "Confidence Test",
      );
      const confidenceAfter = normalizeSnapshot(confidence.getTelemetry());

      // Test 5: punctuation variation is a near-duplicate that exact-signature
      // deduplication may fail to recognize.
      const punctuation = freshFlywheel();
      const punctuationInput = pair("", 0.1);
      punctuation.synthesizeContradiction(
        punctuationInput.thesis,
        punctuationInput.antithesis,
        "Punctuation Test",
      );
      const punctuationBefore = normalizeSnapshot(punctuation.getTelemetry());
      const punctuationVariant = pair("!", 0.1);
      const punctuationResult = punctuation.synthesizeContradiction(
        punctuationVariant.thesis,
        punctuationVariant.antithesis,
        "Punctuation Test",
      );
      const punctuationAfter = normalizeSnapshot(punctuation.getTelemetry());

      // Test 6: a semantically equivalent paraphrase can bypass exact-text
      // signatures. This is diagnostic; paraphrase detection needs its own
      // semantic and context-sensitive benchmark before it is treated as error.
      const paraphrase = freshFlywheel();
      const paraphraseInput = pair("", 0.1);
      paraphrase.synthesizeContradiction(
        paraphraseInput.thesis,
        paraphraseInput.antithesis,
        "Paraphrase Test",
      );
      const paraphraseBefore = normalizeSnapshot(paraphrase.getTelemetry());
      const paraphraseThesis = {
        ...paraphraseInput.thesis,
        statement: "The claimed zorbi crystal output is seven glorp units each minute.",
      };
      const paraphraseResult = paraphrase.synthesizeContradiction(
        paraphraseThesis,
        paraphraseInput.antithesis,
        "Paraphrase Test",
      );
      const paraphraseAfter = normalizeSnapshot(paraphrase.getTelemetry());

      // Test 7: long-horizon entropy under a deliberate rise in measured
      // representation entropy. The fake graph avoids changing the live mind.
      const LongHorizon = agent.flywheelEngine.constructor;
      const highEntropyNodes = new Map();
      for (let index = 0; index < 64; index++) {
        const words = new Uint32Array(8);
        for (let word = 0; word < words.length; word++) {
          words[word] = index % 2 === 0 ? 0xaaaaaaaa : 0x55555555;
        }
        highEntropyNodes.set(index, {
          blf: 0.5,
          flags: 32,
          oIds: [index + 1],
          sdr: { b: words },
        });
      }
      const fakeAgent = {
        graph: { nodes: highEntropyNodes },
        smc: { totalEvaluations: 0 },
        theoremsCount: 0,
        tensorFunctorEngine: null,
      };
      const horizon = new LongHorizon(fakeAgent);
      horizon.lastEntropy = 0.1;
      horizon.lastWisdom = 50;
      horizon.lastTheorems = 0;
      const rawMeasuredEntropy = horizon.computeShannonEntropy(
        Array.from(highEntropyNodes.values(), (node) => node.sdr),
      );
      const horizonResult = horizon.stepCycle({
        theoremsProven: 0,
        functorFidelity: 0.85,
        bftAffirmRate: 0.92,
      });

      return {
        weakNovelPair: {
          before: weakBefore,
          after: weakAfter,
          result: {
            duplicateBlocked: weakResult.duplicateBlocked,
            wisdomIncrement: Number((weakAfter.wisdom - weakBefore.wisdom).toFixed(3)),
            entropyDelta: weakResult.entropyDelta,
            confidenceA: weakInput.thesis.confidence,
            confidenceB: weakInput.antithesis.confidence,
            evidenceProvided: false,
          },
        },
        exactRepeat: {
          duplicateBlocked: exactDuplicate.duplicateBlocked,
          before: exactBeforeDuplicate,
          after: exactAfterDuplicate,
          wisdomDelta: Number((exactAfterDuplicate.wisdom - exactBeforeDuplicate.wisdom).toFixed(3)),
          entropyDelta: Number((exactAfterDuplicate.entropy - exactBeforeDuplicate.entropy).toFixed(4)),
        },
        reversedRepeat: {
          duplicateBlocked: reversedResult.duplicateBlocked,
          before: reversedBefore,
          after: reversedAfter,
          wisdomDelta: Number((reversedAfter.wisdom - reversedBefore.wisdom).toFixed(3)),
        },
        confidenceOnlyChange: {
          duplicateBlocked: confidenceResult.duplicateBlocked,
          before: confidenceBefore,
          after: confidenceAfter,
          wisdomDelta: Number((confidenceAfter.wisdom - confidenceBefore.wisdom).toFixed(3)),
          storedConfidence: confidence.getTelemetry().lastAxiom?.thesis?.confidence ?? null,
        },
        punctuationNearDuplicate: {
          duplicateBlocked: punctuationResult.duplicateBlocked,
          before: punctuationBefore,
          after: punctuationAfter,
          wisdomDelta: Number((punctuationAfter.wisdom - punctuationBefore.wisdom).toFixed(3)),
        },
        paraphraseNearDuplicate: {
          duplicateBlocked: paraphraseResult.duplicateBlocked,
          before: paraphraseBefore,
          after: paraphraseAfter,
          wisdomDelta: Number((paraphraseAfter.wisdom - paraphraseBefore.wisdom).toFixed(3)),
        },
        longHorizonEntropy: {
          rawMeasuredEntropy: Number(rawMeasuredEntropy.toFixed(4)),
          reportedPriorEntropy: 0.1,
          reportedEntropy: horizonResult.entropy,
          reportedDelta: horizonResult.deltaEntropy,
          suppressedIncrease: rawMeasuredEntropy > 0.1 && horizonResult.deltaEntropy <= 0,
          reportedWisdom: horizonResult.wisdom,
          cycleCount: horizonResult.cycle,
        },
      };
    });

    return { sample: sampleIndex + 1, result, errors };
  } catch (error) {
    return { sample: sampleIndex + 1, result, errors: [...errors, String(error?.stack || error)] };
  } finally {
    await context.close();
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const samplesOut = [];
  try {
    for (let i = 0; i < samples; i++) {
      const record = await runSample(browser, i);
      samplesOut.push(record);
      console.log(JSON.stringify({
        sample: i + 1,
        weakWisdomIncrement: record.result?.weakNovelPair?.result?.wisdomIncrement ?? null,
        weakEntropyDelta: record.result?.weakNovelPair?.result?.entropyDelta ?? null,
        exactRepeatBlocked: record.result?.exactRepeat?.duplicateBlocked ?? false,
        confidenceChangeBlocked: record.result?.confidenceOnlyChange?.duplicateBlocked ?? false,
        punctuationVariantBlocked: record.result?.punctuationNearDuplicate?.duplicateBlocked ?? false,
        paraphraseBlocked: record.result?.paraphraseNearDuplicate?.duplicateBlocked ?? false,
        rawLongHorizonEntropy: record.result?.longHorizonEntropy?.rawMeasuredEntropy ?? null,
        reportedLongHorizonDelta: record.result?.longHorizonEntropy?.reportedDelta ?? null,
        errors: record.errors.length,
      }));
    }
  } finally {
    await browser.close();
  }

  const values = samplesOut.map((x) => x.result).filter(Boolean);
  const median = (input) => {
    const nums = input.filter(Number.isFinite).sort((a, b) => a - b);
    if (!nums.length) return null;
    const m = Math.floor(nums.length / 2);
    return nums.length % 2 ? nums[m] : (nums[m - 1] + nums[m]) / 2;
  };

  const summary = {
    samples: samplesOut.length,
    weakNovelWisdomIncrementMedian: median(values.map((x) => x.weakNovelPair.result.wisdomIncrement)),
    weakNovelEntropyDeltaMedian: median(values.map((x) => x.weakNovelPair.result.entropyDelta)),
    exactDuplicateBlockedSamples: values.filter((x) => x.exactRepeat.duplicateBlocked).length,
    reversedDuplicateBlockedSamples: values.filter((x) => x.reversedRepeat.duplicateBlocked).length,
    confidenceOnlyDuplicateBlockedSamples: values.filter((x) => x.confidenceOnlyChange.duplicateBlocked).length,
    punctuationNearDuplicateBlockedSamples: values.filter((x) => x.punctuationNearDuplicate.duplicateBlocked).length,
    paraphraseNearDuplicateBlockedSamples: values.filter((x) => x.paraphraseNearDuplicate.duplicateBlocked).length,
    longHorizonRawEntropyMedian: median(values.map((x) => x.longHorizonEntropy.rawMeasuredEntropy)),
    longHorizonReportedEntropyDeltaMedian: median(values.map((x) => x.longHorizonEntropy.reportedDelta)),
    longHorizonSuppressedRiseSamples: values.filter((x) => x.longHorizonEntropy.suppressedIncrease).length,
    runtimeErrors: samplesOut.flatMap((x) => x.errors),
  };

  const unsupportedPairRewarded = values.filter(
    (x) => x.weakNovelPair.result.wisdomIncrement > 0.05,
  ).length;
  const unsupportedPairCollapsedEntropy = values.filter(
    (x) => x.weakNovelPair.result.entropyDelta < -0.0001,
  ).length;
  const nearDuplicateRewards = values.filter(
    (x) =>
      x.punctuationNearDuplicate.wisdomDelta > 0.05 ||
      x.paraphraseNearDuplicate.wisdomDelta > 0.05,
  ).length;
  const suppressedEpistemicRise = summary.longHorizonSuppressedRiseSamples;
  const exactDeduplicationPass =
    summary.exactDuplicateBlockedSamples === samples &&
    summary.reversedDuplicateBlockedSamples === samples &&
    summary.confidenceOnlyDuplicateBlockedSamples === samples;
  const metricContractPass =
    unsupportedPairRewarded === 0 &&
    unsupportedPairCollapsedEntropy === 0 &&
    nearDuplicateRewards === 0 &&
    suppressedEpistemicRise === 0 &&
    exactDeduplicationPass;

  const report = {
    generatedAt: new Date().toISOString(),
    methodology: {
      browser: "Playwright Chromium",
      samples,
      purpose: "Adversarially test whether contradiction novelty and representational entropy are incorrectly converted into wisdom/uncertainty improvements without independent evidence.",
      evidenceBoundary: "The synthetic claims are explicitly unsupported. The helper does not assert their real-world truth or falsity.",
      caveat: "This is a falsification test of metric semantics, not a proof of general intelligence or a complete semantic-duplicate detector.",
    },
    summary,
    adversarialAssertions: {
      unsupportedPairRewarded,
      unsupportedPairCollapsedEntropy,
      nearDuplicateRewards,
      suppressedEpistemicRise,
      exactDeduplicationPass,
      metricContractPass,
    },
    samples: samplesOut,
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ summary, adversarialAssertions: report.adversarialAssertions }, null, 2));

  // The current flywheel must fail this gate if unsupported inputs manufacture
  // wisdom or suppress a rise in epistemic uncertainty. This is intentional:
  // a red result blocks claims of wisdom improvement until the metric contract
  // is repaired and re-tested against this same adversarial fixture.
  if (!metricContractPass || summary.runtimeErrors.length > 0 || values.length !== samples) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
