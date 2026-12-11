import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const candidateRoot = process.cwd();
const baselineRoot = path.resolve(process.env.BASELINE_ROOT || "../Logic-Octopus-baseline");
const baselineSha = process.env.BASELINE_SHA || "5d0752ca2271a31639e8622f1eec6321703e82fd";
const reportPath = process.env.RUMINATION_AB_REPORT ||
  "artifacts/selector/rumination-signature-browser-ab.json";
const samples = Math.max(7, Number(process.env.RUMINATION_AB_SAMPLES || 7));
const harnessRelative = "experiments/__rumination_signature_harness.html";
const harnessHtml = "<!doctype html><html><head><meta charset='utf-8'><title>Rumination signature A/B</title></head><body>Ready</body></html>";

async function prepareRoot(root, expectedContract) {
  const sourcePath = path.join(root, "src/engine/FocusedThoughtChainEngine.js");
  const source = await fs.readFile(sourcePath, "utf8");
  if (expectedContract === "baseline") {
    if (!source.includes("sdr: conclusionObj.conclusionSDR")) {
      throw new Error("Pinned baseline does not contain the expected premise/conclusion signature mismatch.");
    }
  } else {
    if (
      !source.includes("const inquirySignatureSDR = SDR.simHash(premiseText)") ||
      !source.includes("sdr: inquirySignatureSDR") ||
      !source.includes("SDR.release(inquirySignatureSDR)")
    ) {
      throw new Error("Candidate source does not contain the premise-signature allocation and release.");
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

    const result = await page.evaluate(async ({ build, sample }) => {
      const [
        { FocusedThoughtChainEngine },
        { AutonomousThoughtSelector },
        { SDR }
      ] = await Promise.all([
        import("/src/engine/FocusedThoughtChainEngine.js"),
        import("/src/cognition/AutonomousThoughtSelector.js"),
        import("/src/core/structs.js")
      ]);

      const premise = "Investigate the material properties of zephyrite under pressure";
      const paraphrase = "Explore zephyrite material behaviour when pressure increases";
      const followup = "Examine how that elasticity changes under increasing load";
      const unrelated = "Analyze coastal sediment transport and wave erosion patterns";

      function makeSdr() {
        const sdr = SDR.acquire();
        sdr.b.fill(0);
        sdr.i.fill(0);
        return sdr;
      }

      function activeBits(sdr) {
        const bits = [];
        for (let bit = 0; bit < 256; bit++) {
          if ((sdr.b[bit >>> 5] & (1 << (bit & 31))) !== 0) bits.push(bit);
        }
        return bits;
      }

      function isSet(sdr, bit) {
        return (sdr.b[bit >>> 5] & (1 << (bit & 31))) !== 0;
      }

      function setBit(sdr, bit) {
        sdr.b[bit >>> 5] |= (1 << (bit & 31));
      }

      function clearBit(sdr, bit) {
        sdr.b[bit >>> 5] &= ~(1 << (bit & 31));
      }

      function makeNear(source, flips = 2) {
        const sdr = source.clone();
        const active = activeBits(sdr);
        for (const bit of active.slice(0, flips)) clearBit(sdr, bit);
        let added = 0;
        for (let bit = 0; bit < 256 && added < flips; bit++) {
          if (!isSet(sdr, bit)) {
            setBit(sdr, bit);
            added++;
          }
        }
        return sdr;
      }

      function makeDisjoint(avoid, count = 22) {
        const sdr = makeSdr();
        let added = 0;
        for (let bit = 0; bit < 256 && added < count; bit++) {
          if (avoid.every(other => !isSet(other, bit))) {
            setBit(sdr, bit);
            added++;
          }
        }
        if (added !== count) throw new Error("Could not construct disjoint synthetic signature.");
        return sdr;
      }

      const expectedPremiseSDR = SDR.simHash(premise);
      const conclusionSDR = makeDisjoint([expectedPremiseSDR], 22);
      const paraphraseSDR = makeNear(expectedPremiseSDR, 2);
      const followupSDR = makeNear(conclusionSDR, 2);
      const unrelatedSDR = makeDisjoint([expectedPremiseSDR, conclusionSDR], 22);

      const agent = {
        graph: null,
        epistemicEvidenceLedger: { isValidationRecord: () => false },
        thoughtSelector: null,
        tensorPathEngine: { encodeSentenceToTensor: () => null },
        qaEngine: { autonomousVerifyAssertion: () => null },
        antiHallucinationEngine: { evaluateProposition: () => ({ quarantined: false }) },
        flywheelEngine: { stepCycle: () => null }
      };
      const selector = new AutonomousThoughtSelector(agent);
      agent.thoughtSelector = selector;
      const originalRecordInquiryOutcome = selector.recordInquiryOutcome.bind(selector);
      let producerSignature = null;
      selector.recordInquiryOutcome = (inquiry, outcome) => {
        producerSignature = inquiry?.sdr || null;
        return originalRecordInquiryOutcome(inquiry, outcome);
      };

      const chain = Object.create(FocusedThoughtChainEngine.prototype);
      Object.assign(chain, {
        agent,
        totalChainsFormulated: 1,
        totalMindChanges: 0,
        shortTermMemory: [],
        maxShortTerm: 16
      });

      try {
        await chain.applyByproductLearning(
          premise,
          [],
          {
            conclusionText: "Candidate conclusion about zephyrite elasticity under load",
            nextThoughtSeed: followup,
            conclusionSDR
          },
          [],
          { verificationStatus: "FRONTIER" }
        );

        const stored = selector.visitedSignatures[0];
        if (!stored?.sdr) throw new Error("Thought chain did not record a rumination signature.");

        const probes = [
          { id: "exact_repeat", seed: premise, sdr: expectedPremiseSDR },
          { id: "paraphrased_repeat", seed: paraphrase, sdr: paraphraseSDR },
          { id: "natural_followup", seed: followup, sdr: followupSDR },
          { id: "unrelated", seed: unrelated, sdr: unrelatedSDR }
        ];

        const penalties = {};
        for (const probe of probes) {
          const row = selector.evaluateCandidateInquiries([{
            seed: probe.seed,
            type: "FRONTIER_EXPLORATION",
            sdr: probe.sdr
          }])[0];
          penalties[probe.id] = {
            circularityScore: row.circularityScore,
            circularityPenalty: row.circularityPenalty,
            compositeScore: row.compositeScore
          };
        }

        return {
          build,
          sample,
          storedSeed: stored.seed,
          storedSignatureMatchesPremise: activeBits(stored.sdr).length > 0 &&
            activeBits(stored.sdr).length === activeBits(expectedPremiseSDR).length &&
            activeBits(stored.sdr).every((bit, index) => bit === activeBits(expectedPremiseSDR)[index]),
          storedSignatureMatchesConclusion: activeBits(stored.sdr).length === activeBits(conclusionSDR).length &&
            activeBits(stored.sdr).every((bit, index) => bit === activeBits(conclusionSDR)[index]),
          producerPassedConclusionSDR: producerSignature === conclusionSDR,
          producerSignatureWasPremiseDerived: producerSignature !== conclusionSDR &&
            activeBits(producerSignature).length === activeBits(expectedPremiseSDR).length &&
            activeBits(producerSignature).every((bit, index) => bit === activeBits(expectedPremiseSDR)[index]),
          producerTemporarySDRReturnedToPool: Boolean(producerSignature?._pooled),
          storedSignatureDoesNotAliasProducerTemporary: stored.sdr !== producerSignature,
          penalties,
          visitedSignatureCount: selector.visitedSignatures.length,
          page: { title: document.title }
        };
      } finally {
        selector.destroy();
        for (const sdr of [
          expectedPremiseSDR, conclusionSDR, paraphraseSDR, followupSDR, unrelatedSDR
        ]) SDR.release(sdr);
      }
    }, { build, sample });

    return { ...result, pageErrors };
  } finally {
    await page.close();
  }
}

function summarize(rows) {
  const keys = ["exact_repeat", "paraphrased_repeat", "natural_followup", "unrelated"];
  const medians = Object.fromEntries(keys.map(key => [
    key,
    median(rows.map(row => row.penalties[key].circularityPenalty))
  ]));
  return {
    samples: rows.length,
    medianPenalties: medians,
    premiseSignatureMatches: rows.filter(row => row.storedSignatureMatchesPremise).length,
    conclusionSignatureMatches: rows.filter(row => row.storedSignatureMatchesConclusion).length,
    visitedSignatureCountBounded: rows.every(row => row.visitedSignatureCount <= 32),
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
  baselineServer = startVite(baselineRoot, 4177);
  candidateServer = startVite(candidateRoot, 4178);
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
    baselineReproducesSignatureMismatch:
      baseline.conclusionSignatureMatches === samples &&
      baseline.raw.every(row => row.producerPassedConclusionSDR && !row.producerTemporarySDRReturnedToPool) &&
      baseline.medianPenalties.paraphrased_repeat === 0 &&
      baseline.medianPenalties.natural_followup > 0.8,
    candidateUsesPremiseSignature:
      candidate.premiseSignatureMatches === samples &&
      candidate.raw.every(row =>
        row.producerSignatureWasPremiseDerived &&
        row.producerTemporarySDRReturnedToPool &&
        row.storedSignatureDoesNotAliasProducerTemporary
      ) &&
      candidate.medianPenalties.paraphrased_repeat > 0.8 &&
      candidate.medianPenalties.natural_followup === 0,
    exactDuplicateStillPenalized:
      baseline.medianPenalties.exact_repeat > 1 &&
      candidate.medianPenalties.exact_repeat > 1,
    unrelatedInquiryRemainsUnpenalized:
      baseline.medianPenalties.unrelated === 0 &&
      candidate.medianPenalties.unrelated === 0,
    boundedVisitedMemory:
      baseline.visitedSignatureCountBounded &&
      candidate.visitedSignatureCountBounded,
    noBrowserPageErrors:
      baseline.noBrowserPageErrors && candidate.noBrowserPageErrors
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baselineSha,
    candidateHead: process.env.CANDIDATE_SHA || process.env.GITHUB_SHA || "local-working-tree",
    design: "Paired Chromium A/B of the actual FocusedThoughtChainEngine.applyByproductLearning() and AutonomousThoughtSelector; each call records one inquiry and then probes exact repeat, paraphrased repeat, natural follow-up and unrelated inquiry. Seven sequential alternating-order samples.",
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    limitations: [
      "Uses the production source modules through Vite and Chromium, but substitutes deterministic local controls for unrelated cognitive subsystems.",
      "Does not run a full conversation or external tool call.",
      "The helper asserts the producer-owned temporary SDR is returned to the pool after the selector clones it, while the stored signature remains independently owned.",
      "A promotion decision still requires project lint/type-check and production build."
    ]
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: {
      medianPenalties: baseline.medianPenalties,
      storedConclusionSignature: baseline.conclusionSignatureMatches + "/" + samples
    },
    candidate: {
      medianPenalties: candidate.medianPenalties,
      storedPremiseSignature: candidate.premiseSignatureMatches + "/" + samples
    },
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[rumination-signature-ab] fatal:", error);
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
