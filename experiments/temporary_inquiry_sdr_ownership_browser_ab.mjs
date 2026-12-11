import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const candidateRoot = process.cwd();
const baselineRoot = path.resolve(process.env.BASELINE_ROOT || "../Logic-Octopus-baseline");
const baselineSha = process.env.BASELINE_SHA || "c04cb76f3cb91ed0690a2a191fd68c35ab0f0de3";
const reportPath = process.env.TEMP_INQUIRY_SDR_REPORT ||
  "artifacts/memory/temporary-inquiry-sdr-browser-ab.json";
const samples = Math.max(7, Number(process.env.TEMP_INQUIRY_SDR_SAMPLES || 7));
const iterations = Math.max(40, Number(process.env.TEMP_INQUIRY_SDR_ITERATIONS || 2100));
const harnessRelative = "experiments/__temporary_inquiry_sdr_harness.html";
const harnessHtml = "<!doctype html><html><head><meta charset='utf-8'><title>Temporary inquiry SDR ownership A/B</title></head><body>Ready</body></html>";

async function prepareRoot(root, expected) {
  const pathToChain = path.join(root, "src/engine/FocusedThoughtChainEngine.js");
  const source = await fs.readFile(pathToChain, "utf8");
  if (expected === "baseline") {
    if (source.includes("SDR.release(inquiry.sdr)")) {
      throw new Error("Pinned baseline unexpectedly contains selected inquiry SDR release.");
    }
  } else {
    if (
      !source.includes("if (inquiry?.isTempSDR && inquiry.sdr)") ||
      !source.includes("SDR.release(inquiry.sdr)") ||
      !source.includes("lastSelected.sdr = null")
    ) {
      throw new Error("Candidate source does not contain temporary inquiry SDR cleanup.");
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

async function probeBuild(browser, build, server, sample, mode) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await page.goto(server.origin + "/" + harnessRelative, {
      waitUntil: "domcontentloaded",
      timeout: 60000
    });

    const result = await page.evaluate(async ({ build, sample, mode, iterations }) => {
      const [
        { AutonomousThoughtSelector },
        { FocusedThoughtChainEngine },
        { SDR }
      ] = await Promise.all([
        import("/src/cognition/AutonomousThoughtSelector.js"),
        import("/src/engine/FocusedThoughtChainEngine.js"),
        import("/src/core/structs.js")
      ]);

      const originalAcquire = SDR.acquire;
      const originalRelease = SDR.release;
      let acquireCalls = 0;
      let releaseCalls = 0;
      SDR.acquire = function(...args) {
        acquireCalls++;
        return originalAcquire.apply(SDR, args);
      };
      SDR.release = function(sdr) {
        if (sdr && !sdr._pooled) releaseCalls++;
        return originalRelease.call(SDR, sdr);
      };

      const startOffset = SDR._bufferOffset;
      const startPool = SDR._pool.length;
      const agent = {
        curiosity: 0.1,
        graph: { nodes: new Map() },
        metaprocess: null,
        thoughtChain: null,
        focusedThoughtChain: null
      };
      const selector = new AutonomousThoughtSelector(agent, { minUsefulWorkThreshold: -10 });
      selector.minUsefulWorkThreshold = -10;
      selector.temporalEngine = { detectEpistemicBoundaryGaps: () => [] };
      agent.thoughtSelector = selector;

      const seed = "Investigate the memory allocation lifecycle of a selected cognitive inquiry in the browser runtime";
      let externalSdr = null;
      const suggested = mode === "external"
        ? (() => {
            externalSdr = SDR.simHash("externally owned SDR candidate");
            return [{ seed, type: "FRONTIER_EXPLORATION", sdr: externalSdr }];
          })()
        : [{ seed, type: "FRONTIER_EXPLORATION" }];

      const chain = Object.create(FocusedThoughtChainEngine.prototype);
      Object.assign(chain, {
        agent,
        lastOutputParams: { suggestedNextInquiries: suggested },
        isPonderingChain: false,
        shortTermMemory: [],
        lastConclusion: null
      });

      let formulateCalls = 0;
      chain.formulateThoughtChain = async (text, options) => {
        formulateCalls++;
        if (mode === "throw" && formulateCalls === 1) {
          throw new Error("intentional test failure");
        }
        return {
          success: true,
          seed: text,
          receivedSDR: Object.prototype.hasOwnProperty.call(options, "sdr") ? options.sdr : null
        };
      };

      let caught = false;
      try {
        const count = mode === "repeat" ? iterations : 1;
        for (let index = 0; index < count; index++) {
          chain.lastOutputParams = { suggestedNextInquiries: suggested };
          try {
            await chain.stepContinuousThoughtLoop();
          } catch (error) {
            caught = true;
            if (mode !== "throw") throw error;
          }
        }

        const last = selector.lastSelectedInquiry;
        return {
          build,
          sample,
          mode,
          iterations: mode === "repeat" ? iterations : 1,
          acquireCalls,
          releases: releaseCalls,
          initialPoolSize: startPool,
          finalPoolSize: SDR._pool.length,
          poolDelta: SDR._pool.length - startPool,
          newBackingAllocations: SDR._bufferOffset - startOffset,
          formulateCalls,
          caught,
          ponderingReset: chain.isPonderingChain === false,
          lastSelectedTempAliasCleared: mode === "external"
            ? null
            : (last === null || last?.sdr === null || last?.isTempSDR === false),
          externalOwnerRetained: mode === "external"
            ? Boolean(last?.sdr === externalSdr && !last?.isTempSDR)
            : null
        };
      } finally {
        if (externalSdr) originalRelease.call(SDR, externalSdr);
        selector.destroy();
        SDR.acquire = originalAcquire;
        SDR.release = originalRelease;
      }
    }, { build, sample, mode, iterations });

    return { ...result, pageErrors };
  } finally {
    await page.close();
  }
}

function collect(rows, mode) {
  return rows.filter(row => row.mode === mode);
}

const temporaryFiles = [];
let baselineServer;
let candidateServer;
let browser;

try {
  temporaryFiles.push(await prepareRoot(baselineRoot, "baseline"));
  temporaryFiles.push(await prepareRoot(candidateRoot, "candidate"));
  baselineServer = startVite(baselineRoot, 4185);
  candidateServer = startVite(candidateRoot, 4186);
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
          ...["repeat", "throw", "external"].map(mode => () => probeBuild(browser, "baseline", baselineServer, sample, mode)),
          ...["repeat", "throw", "external"].map(mode => () => probeBuild(browser, "candidate", candidateServer, sample, mode))
        ]
      : [
          ...["repeat", "throw", "external"].map(mode => () => probeBuild(browser, "candidate", candidateServer, sample, mode)),
          ...["repeat", "throw", "external"].map(mode => () => probeBuild(browser, "baseline", baselineServer, sample, mode))
        ];

    for (const run of order) {
      const result = await run();
      (result.build === "baseline" ? baselineRows : candidateRows).push(result);
    }
  }

  const baselineRepeat = collect(baselineRows, "repeat");
  const candidateRepeat = collect(candidateRows, "repeat");
  const baselineThrow = collect(baselineRows, "throw");
  const candidateThrow = collect(candidateRows, "throw");
  const baselineExternal = collect(baselineRows, "external");
  const candidateExternal = collect(candidateRows, "external");

  const gates = {
    baselineShowsUnreturnedTemporarySDRs:
      baselineRepeat.every(row =>
        row.releases === 0 &&
        row.poolDelta === -row.initialPoolSize &&
        row.newBackingAllocations > 0
      ),
    candidateReturnsEveryTemporarySDR:
      candidateRepeat.every(row =>
        row.releases === iterations &&
        row.acquireCalls >= iterations &&
        row.poolDelta === row.releases - row.acquireCalls &&
        row.newBackingAllocations === 0
      ),
    candidateReleasesOnThrownExecution:
      candidateThrow.every(row => row.caught && row.releases === 1 && row.ponderingReset),
    baselineThrowPathMissesRelease:
      baselineThrow.every(row => row.caught && row.releases === 0 && row.ponderingReset),
    callerOwnedSDRIsNeverReleased:
      candidateExternal.every(row => row.releases === 0 && row.externalOwnerRetained),
    selectorDoesNotRetainReleasedPoolAlias:
      candidateRepeat.concat(candidateThrow).every(row => row.lastSelectedTempAliasCleared),
    ponderingLockAlwaysResets:
      baselineRows.concat(candidateRows).every(row => row.ponderingReset),
    noBrowserPageErrors:
      baselineRows.concat(candidateRows).every(row => row.pageErrors.length === 0)
  };

  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] ?? 0;
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baselineSha,
    candidateHead: process.env.GITHUB_SHA || "local-working-tree",
    design: `Paired Chromium A/B of the actual source AutonomousThoughtSelector, FocusedThoughtChainEngine.stepContinuousThoughtLoop, and SDR modules. Seven samples, with ${iterations} selected temporary inquiries per repeat probe, one intentional thrown execution, and one caller-owned SDR control. Build order alternates by sample.`,
    baseline: {
      repeat: {
        samples: baselineRepeat.length,
        medianAcquireCalls: median(baselineRepeat.map(row => row.acquireCalls)),
        medianReleaseCount: median(baselineRepeat.map(row => row.releases)),
        medianPoolDelta: median(baselineRepeat.map(row => row.poolDelta)),
        medianNewBackingAllocations: median(baselineRepeat.map(row => row.newBackingAllocations))
      },
      throw: baselineThrow.map(row => ({ releases: row.releases, caught: row.caught }))
    },
    candidate: {
      repeat: {
        samples: candidateRepeat.length,
        medianAcquireCalls: median(candidateRepeat.map(row => row.acquireCalls)),
        medianReleaseCount: median(candidateRepeat.map(row => row.releases)),
        medianPoolDelta: median(candidateRepeat.map(row => row.poolDelta)),
        medianNewBackingAllocations: median(candidateRepeat.map(row => row.newBackingAllocations))
      },
      throw: candidateThrow.map(row => ({ releases: row.releases, caught: row.caught })),
      callerOwnedSDRReleased: candidateExternal.map(row => row.releases),
      callerOwnerRetained: candidateExternal.map(row => row.externalOwnerRetained)
    },
    metricsDefinition: {
      acquireCalls: "Number of SDR.acquire calls, including a one-time simHash cache clone.",
      poolDelta: "Final minus initial SDR._pool length; a negative value means pool depletion.",
      newBackingAllocations: "Increase in SDR._bufferOffset, counted separately from pooled acquisitions."
    },
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    interpretation: "The SDR pool is preallocated, so acquire calls, pool depletion, and new backing allocations are distinct measurements. The baseline fails to return selected temporary SDRs; the candidate releases each selected temporary SDR, clears the selector diagnostic alias before reuse, and performs cleanup from finally on both success and failure. The one simHash cache clone remains owned by the cache. Caller-owned SDRs remain untouched.",
    limitations: [
      "Runs the actual source modules through Vite and Chromium, including the repository SDR pool; it does not substitute a local pool mock.",
      "The fixture stubs formulateThoughtChain to isolate ownership transfer and test the error boundary; it does not execute the full cognitive reasoning pipeline.",
      "The pool preallocates 2,048 SDRs; the helper reports acquire calls, pool delta, and backing allocations separately."
    ],
    raw: { baseline: baselineRows, candidate: candidateRows }
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ gates, baseline: report.baseline.repeat, candidate: report.candidate.repeat, promotionEligible: report.promotionEligible, report: reportPath }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[temporary-inquiry-sdr-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  for (const server of [baselineServer, candidateServer]) {
    if (server?.child && server.child.exitCode === null) server.child.kill("SIGTERM");
  }
  for (const file of temporaryFiles) await fs.rm(file, { force: true }).catch(() => {});
}
