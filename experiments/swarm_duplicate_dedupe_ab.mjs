import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const candidateRoot = process.cwd();
const baselineRoot = path.resolve(process.env.BASELINE_ROOT || "../Logic-Octopus-baseline");
const baselineSha = process.env.BASELINE_SHA || "unknown";
const reportPath = process.env.SWARM_AB_REPORT || "artifacts/swarm-duplicate-dedupe-ab.json";
const samples = Math.max(5, Number(process.env.SWARM_AB_SAMPLES || 7));
const harnessRelative = "experiments/__swarm_rate_harness.html";
const harnessContent = "<!doctype html><html><head><meta charset='utf-8'><title>Swarm A/B</title></head><body>Ready</body></html>";

async function prepareRoot(root) {
  await fs.access(path.join(root, "src/swarm.js"));
  const file = path.join(root, harnessRelative);
  await fs.writeFile(file, harnessContent);
  return file;
}

function startVite(root, port) {
  const viteCli = path.join(root, "node_modules/vite/bin/vite.js");
  const child = spawn(process.execPath, [viteCli, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: root,
    stdio: "ignore",
    env: { ...process.env, NODE_ENV: "development" }
  });
  const origin = "http://127.0.0.1:" + port;
  return { child, origin };
}

async function waitForServer(server) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.child.exitCode !== null) throw new Error("Vite exited with code " + server.child.exitCode + " at " + server.origin);
    try {
      const response = await fetch(server.origin + "/" + harnessRelative);
      if (response.ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error("Vite server did not become ready at " + server.origin);
}

async function browserProbe(browser, label, origin, scenario, sample) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(origin + "/" + harnessRelative, { waitUntil: "domcontentloaded" });

  const result = await page.evaluate(async ({ scenario, sample }) => {
    const [{ PeerSwarm }, { BloomFilter }] = await Promise.all([
      import(new URL("/src/swarm.js", location.origin).href),
      import(new URL("/src/core/structs.js", location.origin).href)
    ]);

    function makeSwarm() {
      const swarm = Object.create(PeerSwarm.prototype);
      Object.assign(swarm, {
        myId: "local-test-node",
        blacklist: new Set(),
        peerStats: new Map(),
        reputation: new Map(),
        seenFilter: new BloomFilter(4096),
        seenCount: 0,
        msgCount: 0,
        peers: new Map(),
        conns: new Map(),
        syncCount: 0,
        agent: { compassion: null, graph: null }
      });
      return swarm;
    }

    const swarm = makeSwarm();
    let lastPeerId = "ab-peer-" + scenario;
    const originalNow = Date.now;
    let fakeNow = 1000000;
    const repetitions = scenario === "many-unique-peers" ? 2500 : scenario === "many-duplicate-pairs" ? 2400 : scenario === "duplicate-replay" ? 250 : scenario === "unique-flood" ? 250 : 50;
    const intervalMs = scenario === "steady-traffic" ? 250 : 1;
    const started = performance.now();

    try {
      Date.now = () => fakeNow;
      for (let i = 0; i < repetitions; i++) {
        fakeNow += intervalMs;
        const pairIndex = Math.floor(i / 2);
        lastPeerId = scenario === "many-unique-peers" ? "ab-peer-" + i : scenario === "many-duplicate-pairs" ? "ab-pair-peer-" + pairIndex : "ab-peer-" + scenario;
        const messageId = scenario === "duplicate-replay" ? "same-replayed-message" : scenario === "many-duplicate-pairs" ? "pair-" + sample + "-" + pairIndex : scenario + "-" + sample + "-" + i;
        await swarm._handle({
          id: lastPeerId,
          msgId: messageId,
          type: "PING",
          t: fakeNow,
          nodes: 1
        }, "A_B_TEST_SLOT");
      }
    } finally {
      Date.now = originalNow;
    }

    const stats = swarm.peerStats.get(lastPeerId);
    return {
      scenario,
      repetitions,
      elapsedMs: performance.now() - started,
      acceptedMessages: swarm.msgCount,
      seenCount: swarm.seenCount,
      limiterCount: stats ? stats.msgCount : 0,
      estimatedRate: Number((stats ? stats.rate : 0).toFixed(3)),
      reputation: swarm.reputation.get(lastPeerId) ?? null,
      blacklisted: swarm.blacklist.has(lastPeerId),
      peerTracked: swarm.peers.has(lastPeerId),
      hotDuplicateCacheSize: swarm._hotDuplicateMessages ? swarm._hotDuplicateMessages.size : 0,
      trackedPeerCount: swarm.peers.size,
      trackedStatsCount: swarm.peerStats.size
    };
  }, { scenario, sample });

  await page.close();
  return { label, ...result, pageErrors };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

function summarize(results) {
  const scenarios = {};
  for (const scenario of ["duplicate-replay", "unique-flood", "steady-traffic", "many-unique-peers", "many-duplicate-pairs"]) {
    const rows = results.filter(row => row.scenario === scenario);
    scenarios[scenario] = {
      samples: rows.length,
      medianElapsedMs: median(rows.map(row => row.elapsedMs)),
      medianLimiterCount: median(rows.map(row => row.limiterCount)),
      blacklistedSamples: rows.filter(row => row.blacklisted).length,
      medianAcceptedMessages: median(rows.map(row => row.acceptedMessages)),
      medianReputation: median(rows.map(row => row.reputation ?? 0)),
      medianHotDuplicateCacheSize: median(rows.map(row => row.hotDuplicateCacheSize)),
      medianTrackedPeers: median(rows.map(row => row.trackedPeerCount))
    };
  }
  return scenarios;
}

const roots = [baselineRoot, candidateRoot];
const harnessFiles = [];
let baselineServer;
let candidateServer;
let browser;
try {
  for (const root of roots) harnessFiles.push(await prepareRoot(root));
  baselineServer = startVite(baselineRoot, 4173);
  candidateServer = startVite(candidateRoot, 4174);
  await Promise.all([waitForServer(baselineServer), waitForServer(candidateServer)]);
  browser = await chromium.launch({ headless: true });

  const baselineResults = [];
  const candidateResults = [];
  const scenarios = ["duplicate-replay", "unique-flood", "steady-traffic", "many-unique-peers", "many-duplicate-pairs"];

  for (let sample = 0; sample < samples; sample++) {
    for (const scenario of scenarios) {
      // Alternate probe order to reduce systematic warm-up/order bias.
      const baselineFirst = sample % 2 === 0;
      const order = baselineFirst
        ? [
            () => browserProbe(browser, "baseline", baselineServer.origin, scenario, sample),
            () => browserProbe(browser, "candidate", candidateServer.origin, scenario, sample)
          ]
        : [
            () => browserProbe(browser, "candidate", candidateServer.origin, scenario, sample),
            () => browserProbe(browser, "baseline", baselineServer.origin, scenario, sample)
          ];
      const pair = await Promise.all(order.map(run => run()));
      for (const row of pair) (row.label === "baseline" ? baselineResults : candidateResults).push(row);
    }
  }

  const baselineSummary = summarize(baselineResults);
  const candidateSummary = summarize(candidateResults);
  const gates = {
    baselineReproducesDuplicateFalsePositive:
      baselineSummary["duplicate-replay"].blacklistedSamples === samples,
    candidateDoesNotPenalizeDuplicateReplay:
      candidateSummary["duplicate-replay"].blacklistedSamples === 0 &&
      candidateSummary["duplicate-replay"].medianLimiterCount === 2,
    candidateStillBlocksUniqueFlood:
      candidateSummary["unique-flood"].blacklistedSamples === samples,
    candidatePreservesSteadyTraffic:
      candidateSummary["steady-traffic"].blacklistedSamples === 0 &&
      candidateSummary["steady-traffic"].medianAcceptedMessages === 50,
    candidateDoesNotIncreaseUniquePeerLoss:
      Math.abs(
        candidateSummary["many-unique-peers"].medianAcceptedMessages -
        baselineSummary["many-unique-peers"].medianAcceptedMessages
      ) <= Math.max(5, Math.ceil(baselineSummary["many-unique-peers"].medianAcceptedMessages * 0.01)),
    candidateHotDuplicateCacheIsBounded:
      candidateSummary["many-unique-peers"].medianHotDuplicateCacheSize <= 1024 &&
      candidateSummary["many-duplicate-pairs"].medianHotDuplicateCacheSize === 1024,
    candidateProcessesDuplicatePairs:
      candidateSummary["many-duplicate-pairs"].medianAcceptedMessages >=
      baselineSummary["many-duplicate-pairs"].medianAcceptedMessages - 5,
    noBrowserPageErrors:
      [...baselineResults, ...candidateResults].every(row => row.pageErrors.length === 0)
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baselineCommit: baselineSha,
    candidateCommit: process.env.GITHUB_SHA || "local",
    test: "Actual PeerSwarm.prototype._handle() and production BloomFilter loaded in Chromium from baseline and candidate source trees. Deterministic PING traces use a fake clock to compare duplicate replay, unique-message flood, steady traffic, 2,500 unique peers and 1,200 duplicate message-ID pairs to verify the hot-duplicate cache bound.",
    baseline: baselineSummary,
    candidate: candidateSummary,
    improvement: {
      duplicateLimiterOperationsAvoided: {
        baselineMedian: baselineSummary["duplicate-replay"].medianLimiterCount,
        candidateMedian: candidateSummary["duplicate-replay"].medianLimiterCount
      },
      duplicateFalseBlacklistReduction: {
        baselineBlacklisted: baselineSummary["duplicate-replay"].blacklistedSamples,
        candidateBlacklisted: candidateSummary["duplicate-replay"].blacklistedSamples
      }
    },
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    raw: { baseline: baselineResults, candidate: candidateResults }
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: baselineSummary,
    candidate: candidateSummary,
    improvement: report.improvement,
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[swarm-duplicate-dedupe-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  for (const server of [baselineServer, candidateServer]) {
    if (server && server.child && server.child.exitCode === null) server.child.kill("SIGTERM");
  }
  for (const file of harnessFiles) await fs.rm(file, { force: true }).catch(() => {});
}
