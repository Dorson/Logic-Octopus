import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const candidateRoot = process.cwd();
const baselineRoot = path.resolve(process.env.BASELINE_ROOT || "../Logic-Octopus-baseline");
const baselineSha = process.env.BASELINE_SHA || "c04cb76f3cb91ed0690a2a191fd68c35ab0f0de3";
const reportPath = process.env.CONTEXTUAL_NOVELTY_REPORT ||
  "artifacts/selector/contextual-novelty-browser-ab.json";
const samples = Math.max(7, Number(process.env.CONTEXTUAL_NOVELTY_SAMPLES || 7));
const harnessRelative = "experiments/__contextual_novelty_harness.html";
const harnessHtml = "<!doctype html><html><head><meta charset='utf-8'><title>Contextual novelty A/B</title></head><body>Ready</body></html>";

async function prepareRoot(root, expected) {
  const sourcePath = path.join(root, "src/cognition/AutonomousThoughtSelector.js");
  const source = await fs.readFile(sourcePath, "utf8");
  if (expected === "baseline") {
    if (!source.includes("Math.abs(jointEntropy - ctxEntropy) * 2.2")) {
      throw new Error("Pinned baseline does not contain the expected SDR-density entropy heuristic.");
    }
  } else {
    if (
      !source.includes("const contextPop = ctx?.b") ||
      !source.includes("Bitwise.cosine(ctx.b, candSDR.b)") ||
      !source.includes("4 * contextSimilarity * (1 - contextSimilarity)") ||
      !source.includes("contextualNovelty * 0.6")
    ) {
      throw new Error("Candidate source does not contain the contextual-novelty scoring rule.");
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

function top(rows) {
  return rows[0]?.id || null;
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

      function makeSdr() {
        const sdr = SDR.acquire();
        sdr.b.fill(0);
        sdr.i.fill(0);
        return sdr;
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

      function makeBits(start, count = 22) {
        const sdr = makeSdr();
        for (let i = 0; i < count; i++) setBit(sdr, start + i);
        return sdr;
      }

      function makeOverlapVariant(base, share = 20, newStart = 160) {
        const sdr = base.clone();
        const active = [];
        for (let bit = 0; bit < 256; bit++) {
          if (isSet(sdr, bit)) active.push(bit);
        }
        for (const bit of active.slice(share)) clearBit(sdr, bit);
        let added = 0;
        for (let bit = newStart; bit < 256 && added < active.length - share; bit++) {
          if (!isSet(sdr, bit)) {
            setBit(sdr, bit);
            added++;
          }
        }
        if (added !== active.length - share) throw new Error("Could not build overlap variant.");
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
        if (added !== count) throw new Error("Could not build disjoint candidate.");
        return sdr;
      }

      const context = makeBits(0, 22);
      const candidates = [
        { id: "exact_repeat", sdr: context.clone() },
        { id: "highly_related_extension", sdr: makeOverlapVariant(context, 18, 64) },
        { id: "balanced_contextual_extension", sdr: makeOverlapVariant(context, 11, 96) },
        { id: "weakly_related_extension", sdr: makeOverlapVariant(context, 4, 128) },
        { id: "unrelated", sdr: makeDisjoint([context], 22) }
      ];
      const seed = "Investigate the unresolved mechanism behind semantic selection under uncertainty";
      const goalAlignedAgent = {
        graph: { nodes: new Map() },
        metaprocess: {
          goalManager: {
            getCurrentGoal: () => ({ desc: "explicit unrelated goal", sdr: candidates[4].sdr })
          }
        }
      };
      const neutralAgent = { graph: { nodes: new Map() } };

      function rank(agent, activeContext) {
        const selector = new AutonomousThoughtSelector(agent);
        try {
          const evaluated = selector.evaluateCandidateInquiries(
            candidates.map(candidate => ({
              seed,
              type: "FRONTIER_EXPLORATION",
              sdr: candidate.sdr
            })),
            activeContext
          );
          return evaluated.map(row => {
            const candidate = candidates.find(item => item.sdr === row.sdr);
            return {
              id: candidate.id,
              score: row.compositeScore,
              expectedEvidenceGain: row.expectedEvidenceGain,
              contextualNovelty: row.contextualNovelty ?? null,
              goalAlignment: row.goalAlignment
            };
          });
        } finally {
          selector.destroy();
        }
      }

      function timeBatch(agent, activeContext) {
        const selector = new AutonomousThoughtSelector(agent);
        const inputs = candidates.map(candidate => ({
          seed,
          type: "FRONTIER_EXPLORATION",
          sdr: candidate.sdr
        }));
        const batches = [];
        try {
          for (let round = 0; round < 7; round++) {
            const startedAt = performance.now();
            for (let n = 0; n < 1000; n++) {
              selector.evaluateCandidateInquiries(inputs, activeContext);
            }
            batches.push(performance.now() - startedAt);
          }
          return {
            medianBatchMs: [...batches].sort((a, b) => a - b)[3],
            batchMs: batches
          };
        } finally {
          selector.destroy();
        }
      }

      try {
        const emptyContext = makeSdr();
        try {
          const contextOnly = rank(neutralAgent, context);
          const goalAligned = rank(goalAlignedAgent, context);
          const noContext = rank(neutralAgent, null);
          const emptyContextScores = rank(neutralAgent, emptyContext);
          const batch = timeBatch(neutralAgent, context);
          const noContextScoreMap = Object.fromEntries(noContext.map(row => [row.id, row.score]));
          const emptyContextMatchesNoContext = emptyContextScores.every(row =>
            Math.abs(row.score - noContextScoreMap[row.id]) < 1e-9
          );
          return {
            build,
            sample,
            contextOnly,
            goalAligned,
            noContext,
            emptyContextScores,
            emptyContextMatchesNoContext,
            contextOnlyTop: top(contextOnly),
            goalAlignedTop: top(goalAligned),
            batchMedianMs: batch.medianBatchMs,
            batchMs: batch.batchMs
          };
        } finally {
          SDR.release(emptyContext);
        }
      } finally {
        for (const candidate of candidates) SDR.release(candidate.sdr);
        SDR.release(context);
      }
    }, { build, sample });

    return { ...result, pageErrors };
  } finally {
    await page.close();
  }
}

function summarize(rows) {
  return {
    samples: rows.length,
    medianContextScores: Object.fromEntries(
      ["exact_repeat", "highly_related_extension", "balanced_contextual_extension", "weakly_related_extension", "unrelated"]
        .map(id => [id, median(rows.map(row => row.contextOnly.find(item => item.id === id).score))])
    ),
    medianBatchMs: median(rows.map(row => row.batchMedianMs)),
    unrelatedTopSamples: rows.filter(row => row.contextOnlyTop === "unrelated").length,
    balancedContextualTopSamples: rows.filter(row => row.contextOnlyTop === "balanced_contextual_extension").length,
    explicitGoalOverrideSamples: rows.filter(row => row.goalAlignedTop === "unrelated").length,
    emptyContextMatchesNoContextSamples: rows.filter(row => row.emptyContextMatchesNoContext).length,
    finiteScores: rows.every(row =>
      [...row.contextOnly, ...row.goalAligned, ...row.noContext, ...row.emptyContextScores]
        .every(item => Number.isFinite(item.score))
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
  baselineServer = startVite(baselineRoot, 4179);
  candidateServer = startVite(candidateRoot, 4180);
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
    baselineReproducesUnrelatedNoveltyBias:
      baseline.unrelatedTopSamples === samples,
    candidatePrioritizesContextualNovelty:
      candidate.balancedContextualTopSamples === samples,
    explicitGoalAlignmentStillOverridesContext:
      candidate.explicitGoalOverrideSamples === samples,
    noContextFallbackPreserved:
      candidate.emptyContextMatchesNoContextSamples === samples,
    finiteScores:
      baseline.finiteScores && candidate.finiteScores,
    noBrowserPageErrors:
      baseline.noBrowserPageErrors && candidate.noBrowserPageErrors
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baselineSha,
    candidateHead: process.env.GITHUB_SHA || "local-working-tree",
    design: "Paired Chromium A/B of the actual AutonomousThoughtSelector. Each sample scores equal-size controlled SDR candidates with exact, high, balanced, weak and zero context overlap; tests an explicit goal-alignment override and absent/empty-context fallback. Seven sequential alternating-order samples.",
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    interpretation: "The current density-delta heuristic can rank a completely unrelated candidate above context-linked novelty. The candidate uses a bounded cosine-based inverted-U proxy to balance semantic relevance and residual novelty. Explicit goal alignment remains independently weighted. This is a prioritization heuristic, not mutual information or evidence validation.",
    limitations: [
      "Synthetic SDRs and controlled text fixtures isolate the selector's scoring behavior.",
      "The helper uses production selector source modules through Vite and Chromium, but does not execute full multi-turn reasoning or external tools.",
      "Candidate lint/type-check and production build are required before promotion."
    ]
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: {
      unrelatedTop: baseline.unrelatedTopSamples + "/" + samples,
      medianBatchMs: baseline.medianBatchMs
    },
    candidate: {
      contextualNoveltyTop: candidate.balancedContextualTopSamples + "/" + samples,
      explicitGoalOverride: candidate.explicitGoalOverrideSamples + "/" + samples,
      emptyContextFallback: candidate.emptyContextMatchesNoContextSamples + "/" + samples,
      medianBatchMs: candidate.medianBatchMs
    },
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[contextual-novelty-ab] fatal:", error);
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
