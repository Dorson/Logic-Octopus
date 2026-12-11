import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const candidateRoot = process.cwd();
const baselineRoot = path.resolve(process.env.BASELINE_ROOT || "../Logic-Octopus-baseline");
const baselineSha = process.env.BASELINE_SHA || "3c08f9b305947c3489e792a7a7b358e33f4e72bf";
const reportPath = process.env.CURIOSITY_DRIVE_REPORT ||
  "artifacts/selector/curiosity-drive-browser-ab.json";
const samples = Math.max(7, Number(process.env.CURIOSITY_DRIVE_SAMPLES || 7));
const harnessRelative = "experiments/__curiosity_drive_harness.html";
const harnessHtml = "<!doctype html><html><head><meta charset='utf-8'><title>Curiosity drive A/B</title></head><body>Ready</body></html>";

async function prepareRoot(root, expected) {
  const sourcePath = path.join(root, "src/cognition/AutonomousThoughtSelector.js");
  const source = await fs.readFile(sourcePath, "utf8");
  if (expected === "baseline") {
    if (
      !source.includes("const epistemicUncertainty = Math.max(0.1, (1.0 - belief) * 0.7 + (1.0 - familiarity) * 0.3);") ||
      !source.includes("if (familiarity > 0.85 && belief > 0.85 && epistemicUncertainty < 0.25)")
    ) {
      throw new Error("Pinned baseline does not contain the expected curiosity/scoring mismatch.");
    }
  } else {
    if (
      source.includes("ucbRadius") ||
      !source.includes("        explorationBonus +") ||
      !source.includes("const curiosityDrive = Number.isFinite(curiosity)") ||
      !source.includes("curiosityDrive < 0.75") ||
      !source.includes("this.weights.curiosityDrive * curiosityDrive") ||
      !source.includes("curiosityDrive,")
    ) {
      throw new Error("Candidate source must preserve current UCB scoring and contain the separate bounded curiosity-drive signal.");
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
  const sorted = [...values].sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)] ?? null;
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
        { AutonomousThoughtSelector },
        { SDR }
      ] = await Promise.all([
        import("/src/cognition/AutonomousThoughtSelector.js"),
        import("/src/core/structs.js")
      ]);

      const seed = "Revisit a familiar concept because its implications remain strategically important";
      const sdr = SDR.simHash(seed);
      const knownLowCuriosity = {
        lbl: "well-known-low-curiosity",
        fam: 230,
        blf: 0.95,
        curiosity: 0.10,
        sdr
      };
      const knownHighCuriosity = {
        lbl: "well-known-high-curiosity",
        fam: 230,
        blf: 0.95,
        curiosity: 0.95,
        sdr
      };
      const genuinelyUnknown = {
        lbl: "unknown-low-curiosity",
        fam: 20,
        blf: 0.20,
        curiosity: 0.10,
        sdr
      };

      function evaluate(agentCuriosity, candidates) {
        const agent = {
          curiosity: agentCuriosity,
          graph: { nodes: new Map() },
          metaprocess: null
        };
        const selector = new AutonomousThoughtSelector(agent);
        try {
          const rows = selector.evaluateCandidateInquiries(candidates.map(node => ({
            seed,
            concept: node.lbl,
            node,
            sdr,
            type: "FRONTIER_EXPLORATION"
          })));
          return rows.map(row => ({
            concept: row.concept,
            score: row.compositeScore,
            superficial: row.isMerelyInterestingAssociation,
            epistemicUncertainty: row.epistemicUncertainty,
            expectedEvidenceGain: row.expectedEvidenceGain,
            curiosityDrive: row.curiosityDrive ?? null,
            verificationYield: row.verificationYield
          }));
        } finally {
          selector.destroy();
        }
      }

      // Same familiarity, belief, SDR, seed and type. Only node curiosity changes.
      const localCuriosity = evaluate(0.10, [knownLowCuriosity, knownHighCuriosity]);
      // The global curiosity fallback should remain operational when a node has no local value.
      const globalHigh = evaluate(0.95, [{
        lbl: "well-known-global-curiosity",
        fam: 230,
        blf: 0.95,
        sdr
      }]);
      const globalLow = evaluate(0.10, [{
        lbl: "well-known-global-low-curiosity",
        fam: 230,
        blf: 0.95,
        sdr
      }]);
      const unknownControl = evaluate(0.10, [genuinelyUnknown]);

      // Probe the threshold neighborhood and the entire upper drive range. The
      // diagnostic label may switch at 0.75, but selector utility must stay smooth.
      const curiositySweep = [0.74, 0.745, 0.75, 0.755, 0.76, 0.95, 1.0]
        .map(level => ({
          inputCuriosity: level,
          ...evaluate(0.10, [{
            lbl: `curiosity-boundary-${level}`,
            fam: 230,
            blf: 0.95,
            curiosity: level,
            sdr
          }])[0]
        }));

      const byConcept = Object.fromEntries([...localCuriosity, ...globalHigh, ...globalLow, ...unknownControl]
        .map(row => [row.concept, row]));

      const candidates = [
        { seed, concept: knownLowCuriosity.lbl, node: knownLowCuriosity, sdr, type: "FRONTIER_EXPLORATION" },
        { seed, concept: knownHighCuriosity.lbl, node: knownHighCuriosity, sdr, type: "FRONTIER_EXPLORATION" }
      ];
      const timingSelector = new AutonomousThoughtSelector({
        curiosity: 0.1,
        graph: { nodes: new Map() },
        metaprocess: null
      });
      const batches = [];
      try {
        for (let round = 0; round < 7; round++) {
          const startedAt = performance.now();
          for (let i = 0; i < 1000; i++) {
            timingSelector.evaluateCandidateInquiries(candidates);
          }
          batches.push(performance.now() - startedAt);
        }
      } finally {
        timingSelector.destroy();
        SDR.release(sdr);
      }

      return {
        build,
        sample,
        localCuriosity,
        globalHigh: globalHigh[0],
        globalLow: globalLow[0],
        unknownControl: unknownControl[0],
        curiositySweep,
        rows: byConcept,
        batchMedianMs: [...batches].sort((a, b) => a - b)[Math.floor(batches.length / 2)],
        batchMs: batches
      };
    }, { build, sample });

    return { ...result, pageErrors };
  } finally {
    await page.close();
  }
}

function summarize(rows) {
  const medianOf = selector => median(rows.map(row => selector(row)));
  return {
    samples: rows.length,
    baselineLowCuriositySuperficial: rows.filter(row =>
      row.rows["well-known-low-curiosity"].superficial
    ).length,
    baselineHighCuriositySuperficial: rows.filter(row =>
      row.rows["well-known-high-curiosity"].superficial
    ).length,
    candidateLowCuriositySuperficial: rows.filter(row =>
      row.rows["well-known-low-curiosity"].superficial
    ).length,
    candidateHighCuriosityNotSuperficial: rows.filter(row =>
      !row.rows["well-known-high-curiosity"].superficial
    ).length,
    candidateHighLocalCuriosityTop: rows.filter(row =>
      row.rows["well-known-high-curiosity"].score >
      row.rows["well-known-low-curiosity"].score
    ).length,
    candidateEpistemicUncertaintySameAcrossCuriosity: rows.filter(row =>
      Math.abs(
        row.rows["well-known-high-curiosity"].epistemicUncertainty -
        row.rows["well-known-low-curiosity"].epistemicUncertainty
      ) < 1e-9 &&
      Math.abs(
        row.rows["well-known-high-curiosity"].expectedEvidenceGain -
        row.rows["well-known-low-curiosity"].expectedEvidenceGain
      ) < 1e-9
    ).length,
    candidateGlobalCuriosityRespected: rows.filter(row =>
      !row.globalHigh.superficial &&
      row.globalHigh.curiosityDrive >= 0.9 &&
      row.globalLow.superficial &&
      row.globalLow.curiosityDrive <= 0.11
    ).length,
    curiositySweepMonotonic: rows.filter(row =>
      row.curiositySweep.every((item, index, sweep) =>
        index === 0 || item.score >= sweep[index - 1].score - 1e-9
      )
    ).length,
    maxCuriositySweepScoreSlope: Math.max(...rows.flatMap(row =>
      row.curiositySweep.slice(1).map((item, index) =>
        Math.abs(item.score - row.curiositySweep[index].score) /
        Math.abs(item.inputCuriosity - row.curiositySweep[index].inputCuriosity)
      )
    )),
    genuinelyUnknownRemainsUnpenalized: rows.filter(row =>
      !row.unknownControl.superficial &&
      row.unknownControl.epistemicUncertainty > 0.7
    ).length,
    medianEvaluationBatchMs: medianOf(row => row.batchMedianMs),
    finiteScores: rows.every(row =>
      [...row.localCuriosity, row.globalHigh, row.globalLow, row.unknownControl]
        .every(item => Number.isFinite(item.score) &&
          Number.isFinite(item.epistemicUncertainty) &&
          Number.isFinite(item.expectedEvidenceGain))
    ),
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
  baselineServer = startVite(baselineRoot, 4183);
  candidateServer = startVite(candidateRoot, 4184);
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
    baselineIgnoresLocalCuriosity:
      baseline.baselineLowCuriositySuperficial === samples &&
      baseline.baselineHighCuriositySuperficial === samples,
    candidateUsesCuriosityToGateSuperficialPenalty:
      candidate.candidateLowCuriositySuperficial === samples &&
      candidate.candidateHighCuriosityNotSuperficial === samples,
    highLocalCuriosityCanReopenKnownConcept:
      candidate.candidateHighLocalCuriosityTop === samples,
    curiosityDoesNotMasqueradeAsEvidence:
      candidate.candidateEpistemicUncertaintySameAcrossCuriosity === samples,
    curiosityScoreIsMonotonicAcrossBoundary:
      candidate.curiositySweepMonotonic === samples,
    curiosityBoundaryHasNoUtilityCliff:
      candidate.maxCuriositySweepScoreSlope < 2.5,
    globalCuriosityFallbackPreserved:
      candidate.candidateGlobalCuriosityRespected === samples,
    genuineEpistemicUnknownStillRecognized:
      candidate.genuinelyUnknownRemainsUnpenalized === samples,
    finiteScoresAndNoBrowserErrors:
      candidate.finiteScores && baseline.finiteScores &&
      candidate.noBrowserPageErrors && baseline.noBrowserPageErrors
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baselineSha,
    candidateHead: process.env.CANDIDATE_SHA || process.env.GITHUB_SHA || "local-working-tree",
    design: "Paired Chromium A/B of the actual AutonomousThoughtSelector.evaluateCandidateInquiries() source module. High-familiarity/high-belief target nodes have identical SDR, seed, type and belief; only local curiosity differs. Global curiosity fallback, a genuinely unknown low-curiosity control and seven values around the 0.75 diagnostic boundary test score smoothness. Seven sequential alternating-order samples.",
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    interpretation: "The current selector reads the agent/node curiosity value but does not use it in uncertainty, superficial-association gating or the composite score. The candidate treats curiosity as a bounded motivational input, not evidence: high curiosity can reopen a known-but-interesting concept while its epistemic uncertainty/evidence-gain fields remain unchanged. Low-curiosity well-known nodes remain damped and genuinely unknown nodes remain recognized.",
    limitations: [
      "Uses production selector source modules through Vite and Chromium, with deterministic graph/SDR fixtures.",
      "Does not represent the full population distribution of curiosity values or long-horizon closed-loop behavior.",
      "Candidate lint/type-check and production build are required before promotion."
    ]
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ baseline, candidate, gates, promotionEligible: report.promotionEligible, report: reportPath }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[curiosity-drive-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  for (const server of [baselineServer, candidateServer]) {
    if (server?.child && server.child.exitCode === null) server.child.kill("SIGTERM");
  }
  for (const file of temporaryFiles) await fs.rm(file, { force: true }).catch(() => {});
}
