import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const candidateRoot = process.cwd();
const baselineRoot = path.resolve(process.env.BASELINE_ROOT || "../Logic-Octopus-baseline");
const baselineSha = process.env.BASELINE_SHA || "5d0752ca2271a31639e8622f1eec6321703e82fd";
const samples = Math.max(7, Number(process.env.SENSORY_SWEEP_SAMPLES || 7));
const syntheticFiles = Math.max(5000, Number(process.env.SENSORY_SWEEP_FILES || 8000));
const harnessRelative = "experiments/__sensory_sweep_harness.html";
const harnessHtml = "<!doctype html><html><head><meta charset='utf-8'><title>Sensory sweep A/B</title></head><body>Ready</body></html>";

async function prepareRoot(root) {
  await fs.access(path.join(root, "src/agent/AgentCore.js"));
  const file = path.join(root, harnessRelative);
  await fs.writeFile(file, harnessHtml);
  return file;
}

function startVite(root, port) {
  const cli = path.join(root, "node_modules/vite/bin/vite.js");
  const child = spawn(process.execPath, [
    cli, "--host", "127.0.0.1", "--port", String(port), "--strictPort"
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

    const result = await page.evaluate(async ({ build, sample, syntheticFiles }) => {
      const [
        { registerWebTools },
        { registerLogicTools },
        { ToolForge },
        { VFS },
        { AgentCore },
        { RNG }
      ] = await Promise.all([
        import("/src/tools/WebTools.js"),
        import("/src/tools/LogicTools.js"),
        import("/src/ToolForge.js"),
        import("/src/vfs.js"),
        import("/src/agent/AgentCore.js"),
        import("/src/utils.js")
      ]);

      const oldAgent = ToolForge.agent;
      const oldUse = ToolForge.use;
      const oldNat = ToolForge._nat;
      const oldRngNext = RNG.next;
      const originalEntries = Array.from(VFS.files.entries());
      const originalRegistry = Array.from(ToolForge.registry.entries());
      let registrationCount = 0;
      let fsListCalls = 0;
      let listingMs = 0;
      let rootInventoryChars = 0;
      let sweepOutputChars = 0;
      let sweepOutput = "";
      const registrationNames = [];

      try {
        VFS.files.clear();
        for (let i = 0; i < syntheticFiles; i++) {
          const path = "/alpha/synthetic-file-" + String(i).padStart(6, "0") + ".txt";
          VFS.files.set(path, {
            path,
            type: "text/plain",
            size: 0,
            created: 0,
            modified: 0
          });
        }

        ToolForge.registry.clear();
        ToolForge.agent = {
          graph: { nodes: new Map() },
          swarm: { peers: new Map() },
          metaprocess: {
            currentState: "BENCHMARK",
            goalManager: { getCurrentGoal: () => ({ desc: "bounded sensory sweep A/B" }) }
          },
          curiosity: 0.7
        };

        ToolForge._nat = function(name, ...args) {
          if (name === "bit_sensory_sweep") {
            registrationCount++;
            registrationNames.push(name);
          }
          return oldNat.call(this, name, ...args);
        };

        ToolForge.use = async function(name, args) {
          if (name !== "fs_list") {
            throw new Error("Unexpected nested ToolForge call: " + name);
          }
          fsListCalls++;
          const prefix = String(args || "/");
          const start = performance.now();
          const files = VFS.list(prefix);
          listingMs += performance.now() - start;
          rootInventoryChars = files.reduce((total, file) => total + file.length + 1, 0);
          return "Files in VFS (" + prefix + "):\n" + files.join("\n");
        };

        // Mirrors ToolForge.init() registration order: WebTools before LogicTools.
        registerWebTools(ToolForge);
        registerLogicTools(ToolForge);

        const sensoryTool = ToolForge.registry.get("bit_sensory_sweep");
        if (!sensoryTool || typeof sensoryTool.fn !== "function") {
          throw new Error("bit_sensory_sweep was not registered");
        }
        const sweepStarted = performance.now();
        sweepOutput = await sensoryTool.fn("");
        const toolDurationMs = performance.now() - sweepStarted;
        sweepOutputChars = String(sweepOutput).length;

        // Exercise the real AgentCore._autonomic() method while holding the
        // tool promise open. This reveals duplicate in-flight requests and
        // whether telemetry is incorrectly sent into knowledge ingestion.
        ToolForge.use = function(name, args) {
          return new Promise(resolve => pendingRequests.push({ name, args, resolve }));
        };
        const pendingRequests = [];
        const ingestPayloadLengths = [];
        const agent = Object.create(AgentCore.prototype);
        Object.assign(agent, {
          ctxSDR: { entropy: () => 0.1 },
          curiosity: 0.8,
          boredom: 0.95,
          coherence: 0.4,
          reasoning: null,
          swarm: { hasActivePeers: () => false },
          ingest: payload => ingestPayloadLengths.push(String(payload).length),
          _sensorySweepInFlight: false,
          _lastSensorySweepAt: 0
        });

        let rngCalls = 0;
        RNG.next = () => (rngCalls++ % 2 === 0 ? 0 : 0.5);
        for (let i = 0; i < 12; i++) agent._autonomic();
        await new Promise(resolve => setTimeout(resolve, 0));

        const requestsAfterBurst = pendingRequests.length;
        const inFlightDuringBurst = Boolean(agent._sensorySweepInFlight);
        const largeTelemetry = "SENSORY_PAYLOAD_" + "x".repeat(120000);
        for (const request of pendingRequests) request.resolve(largeTelemetry);
        await new Promise(resolve => setTimeout(resolve, 0));

        const ingestCallsAfterBurst = ingestPayloadLengths.length;
        const inFlightAfterCompletion = Boolean(agent._sensorySweepInFlight);

        // A follow-up call inside the 30-second cooldown must be suppressed.
        agent._autonomic();
        await new Promise(resolve => setTimeout(resolve, 0));
        const requestsDuringCooldown = pendingRequests.length - requestsAfterBurst;

        // Advancing the timestamp beyond the cooldown should permit one new sweep.
        agent._lastSensorySweepAt = Date.now() - 30001;
        agent._autonomic();
        await new Promise(resolve => setTimeout(resolve, 0));
        const requestsAfterCooldownExpiry = pendingRequests.length - requestsAfterBurst;

        for (const request of pendingRequests.slice(requestsAfterBurst)) {
          request.resolve("compact sensory status");
        }
        await new Promise(resolve => setTimeout(resolve, 0));

        return {
          build,
          sample,
          syntheticFiles,
          registrationCount,
          registrationNames,
          fsListCalls,
          rootInventoryChars,
          sweepOutputChars,
          sweepOutputPreview: String(sweepOutput).slice(0, 180),
          listingMs,
          toolDurationMs,
          autonomic: {
            requestsAfterBurst,
            inFlightDuringBurst,
            ingestCallsAfterBurst,
            ingestedPayloadChars: ingestPayloadLengths.reduce((a, b) => a + b, 0),
            inFlightAfterCompletion,
            requestsDuringCooldown,
            requestsAfterCooldownExpiry,
            totalIngestCalls: ingestPayloadLengths.length
          }
        };
      } finally {
        ToolForge.use = oldUse;
        ToolForge._nat = oldNat;
        ToolForge.agent = oldAgent;
        ToolForge.registry.clear();
        for (const [name, tool] of originalRegistry) ToolForge.registry.set(name, tool);
        RNG.next = oldRngNext;
        VFS.files.clear();
        for (const [filePath, value] of originalEntries) VFS.files.set(filePath, value);
      }
    }, { build, sample, syntheticFiles });

    return { ...result, pageErrors };
  } finally {
    await page.close();
  }
}

function summarize(rows) {
  return {
    samples: rows.length,
    medianRegistrationCount: median(rows.map(row => row.registrationCount)),
    medianSweepOutputChars: median(rows.map(row => row.sweepOutputChars)),
    medianRootInventoryChars: median(rows.map(row => row.rootInventoryChars)),
    medianRootListingMs: median(rows.map(row => row.listingMs)),
    medianRequestsAfterBurst: median(rows.map(row => row.autonomic.requestsAfterBurst)),
    medianIngestCallsAfterBurst: median(rows.map(row => row.autonomic.ingestCallsAfterBurst)),
    medianIngestedPayloadChars: median(rows.map(row => row.autonomic.ingestedPayloadChars)),
    allRequestsBounded: rows.every(row => Number.isFinite(row.autonomic.requestsAfterBurst)),
    noBrowserPageErrors: rows.every(row => row.pageErrors.length === 0),
    raw: rows
  };
}

const temporaryFiles = [];
let baselineServer;
let candidateServer;
let browser;

try {
  temporaryFiles.push(await prepareRoot(baselineRoot));
  temporaryFiles.push(await prepareRoot(candidateRoot));
  baselineServer = startVite(baselineRoot, 4181);
  candidateServer = startVite(candidateRoot, 4182);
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
      const row = await run();
      (row.build === "baseline" ? baselineRows : candidateRows).push(row);
    }
  }

  const baseline = summarize(baselineRows);
  const candidate = summarize(candidateRows);
  const gates = {
    baselineReproducesShadowedRootSweep:
      baseline.raw.every(row =>
        row.registrationCount === 2 &&
        row.fsListCalls === 1 &&
        row.rootInventoryChars > 50000 &&
        row.sweepOutputChars > 50000
      ),
    candidateUsesSingleCompactSweep:
      candidate.raw.every(row =>
        row.registrationCount === 1 &&
        row.fsListCalls === 0 &&
        row.sweepOutputChars <= 512
      ),
    baselineStartsOverlappingAutonomicSweeps:
      baseline.raw.every(row => row.autonomic.requestsAfterBurst >= 10),
    candidateAutonomicSweepIsSingleFlight:
      candidate.raw.every(row =>
        row.autonomic.requestsAfterBurst === 1 &&
        row.autonomic.inFlightDuringBurst === true &&
        row.autonomic.inFlightAfterCompletion === false
      ),
    candidateCooldownSuppressesImmediateRepeat:
      candidate.raw.every(row => row.autonomic.requestsDuringCooldown === 0),
    candidateAllowsSweepAfterCooldown:
      candidate.raw.every(row => row.autonomic.requestsAfterCooldownExpiry === 1),
    baselineFeedsTelemetryIntoKnowledge:
      baseline.raw.every(row => row.autonomic.ingestCallsAfterBurst >= 10 &&
        row.autonomic.ingestedPayloadChars >= 1200000),
    candidateDoesNotIngestTelemetry:
      candidate.raw.every(row => row.autonomic.ingestCallsAfterBurst === 0 &&
        row.autonomic.totalIngestCalls === 0),
    noBrowserPageErrors:
      baseline.noBrowserPageErrors && candidate.noBrowserPageErrors
  };

  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    repository: "Dorson/Logic-Octopus",
    baselineSha,
    candidateHead: process.env.CANDIDATE_SHA || process.env.GITHUB_SHA || "local-working-tree",
    design: "Seven paired, alternating-order source-module Chromium samples. Each sample registers WebTools then LogicTools exactly as ToolForge.init does, enumerates a synthetic VFS root with thousands of files, then drives the actual AgentCore._autonomic method with a held sensory-tool promise to detect overlap, cooldown, and telemetry ingestion.",
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    limitations: [
      "The VFS workload is synthetic (8,000 paths) and measures root-listing and payload fan-out, not the user's exact persisted file count.",
      "The autonomic probe stubs the ToolForge promise and ingest sink to measure request concurrency and payload delivery; it does not run the full KnowledgeManager chunk processor.",
      "The application scheduler and unrelated cognitive subsystems are not run as an end-to-end session."
    ]
  };

  const reportPath = "artifacts/diagnostics/sensory-sweep-bounded-browser-ab.json";
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: {
      registrations: baseline.medianRegistrationCount,
      sweepOutputChars: baseline.medianSweepOutputChars,
      rootInventoryChars: baseline.medianRootInventoryChars,
      requestsAfterBurst: baseline.medianRequestsAfterBurst,
      ingestsAfterBurst: baseline.medianIngestCallsAfterBurst
    },
    candidate: {
      registrations: candidate.medianRegistrationCount,
      sweepOutputChars: candidate.medianSweepOutputChars,
      rootInventoryChars: candidate.medianRootInventoryChars,
      requestsAfterBurst: candidate.medianRequestsAfterBurst,
      ingestsAfterBurst: candidate.medianIngestCallsAfterBurst,
      requestsDuringCooldown: median(candidate.raw.map(row => row.autonomic.requestsDuringCooldown))
    },
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[sensory-sweep-bounded-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  for (const server of [baselineServer, candidateServer]) {
    if (server?.child && server.child.exitCode === null) server.child.kill("SIGTERM");
  }
  for (const file of temporaryFiles) await fs.rm(file, { force: true }).catch(() => {});
}
