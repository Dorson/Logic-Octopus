import fs from "node:fs/promises";
import os from "node:os";
import { resolve, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

const BASELINE_URL = process.env.BASELINE_URL || "http://127.0.0.1:4173/";
const CANDIDATE_URL = process.env.CANDIDATE_URL || "http://127.0.0.1:4174/";
const BASELINE_SHA = process.env.BASELINE_SHA || null;
const CANDIDATE_SHA = process.env.CANDIDATE_SHA || null;
const OBSERVATION_MS = Number(process.env.OBSERVATION_MS || 300000);
const SAMPLE_INTERVAL_MS = Number(process.env.SAMPLE_INTERVAL_MS || 15000);
const STARTUP_TIMEOUT_MS = Number(process.env.STARTUP_TIMEOUT_MS || 150000);
const OUTPUT = process.env.OUTPUT_PATH || "artifacts/mdl-runtime-ab/report.json";
const PROMPTS = [
  {
    atMs: 60000,
    id: "architecture-critique",
    text: "What is the dumbest or weakest part of the codebase? Only claim things you have actually inspected or observed. Separate direct evidence from inference, and say clearly what you cannot inspect."
  },
  {
    atMs: 180000,
    id: "runtime-self-observation",
    text: "Look at your own recent cognitive activity. What repeated operation, bottleneck, loop, or useful behavior can you substantiate from your actual runtime state? Cite concrete signals and distinguish measurement from interpretation."
  }
];

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function processTreeStats(rootPid) {
  try {
    const rows = execFileSync("ps", ["-eo", "pid=,ppid=,pcpu=,rss=,comm="], { encoding: "utf8" })
      .trim().split("\n").map(line => {
        const parts = line.trim().split(/\s+/);
        return { pid: Number(parts[0]), ppid: Number(parts[1]), cpu: Number(parts[2]), rssKb: Number(parts[3]), comm: parts.slice(4).join(" ") };
      }).filter(row => Number.isFinite(row.pid));
    const descendants = new Set([rootPid]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) {
        if (descendants.has(row.ppid) && !descendants.has(row.pid)) {
          descendants.add(row.pid);
          changed = true;
        }
      }
    }
    const selected = rows.filter(row => descendants.has(row.pid));
    return {
      processCount: selected.length,
      cpuPercentAverage: Number(selected.reduce((sum, row) => sum + row.cpu, 0).toFixed(2)),
      rssMb: Number((selected.reduce((sum, row) => sum + row.rssKb, 0) / 1024).toFixed(1)),
      processes: selected.map(row => ({ pid: row.pid, cpuPercentAverage: row.cpu, rssMb: Number((row.rssKb / 1024).toFixed(1)), command: row.comm }))
    };
  } catch (error) {
    return { error: String(error) };
  }
}

async function setupArm(name, url) {
  const server = await chromium.launchServer({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  const browser = await chromium.connect(server.wsEndpoint());
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => {
    const probe = { last: performance.now(), lags: [], startedAt: Date.now() };
    window.__runtimeProbe = probe;
    setInterval(() => {
      const now = performance.now();
      const lag = Math.max(0, now - probe.last - 100);
      probe.last = now;
      probe.lags.push(lag);
      if (probe.lags.length > 3600) probe.lags.shift();
    }, 100);
  });
  await context.route("**/*", route => {
    const requestUrl = new URL(route.request().url());
    const local = requestUrl.hostname === "127.0.0.1" || requestUrl.hostname === "localhost";
    if (local) return route.continue();
    return route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  const arm = {
    name, url, server, browser, context, page,
    cdp: await context.newCDPSession(page),
    startedAt: Date.now(),
    bootMs: null,
    consoleErrors: [],
    pageErrors: [],
    requestFailures: [],
    samples: [],
    prompts: [],
    terminalSnapshots: [],
    baselineCdpMetrics: null,
    lastSampleAt: null
  };
  page.on("console", message => {
    if (message.type() === "error" && arm.consoleErrors.length < 200) {
      arm.consoleErrors.push({ at: Date.now(), text: message.text().slice(0, 1200) });
    }
  });
  page.on("pageerror", error => {
    if (arm.pageErrors.length < 200) arm.pageErrors.push({ at: Date.now(), text: String(error).slice(0, 2000) });
  });
  page.on("requestfailed", request => {
    if (arm.requestFailures.length < 200) {
      arm.requestFailures.push({ at: Date.now(), url: request.url().slice(0, 500), error: request.failure()?.errorText || "unknown" });
    }
  });
  await arm.cdp.send("Performance.enable");
  await arm.cdp.send("Runtime.enable");
  const navStart = Date.now();
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => window.Octopus && window.Octopus.bootPromise, null, { timeout: STARTUP_TIMEOUT_MS });
  await page.waitForFunction(() => window.Octopus && window.Octopus._booted === true, null, { timeout: STARTUP_TIMEOUT_MS });
  arm.bootMs = Date.now() - navStart;
  await page.evaluate(() => {
    const graph = window.Octopus?.graph;
    if (graph) {
      graph.collectMdlDiagnostics = true;
      graph.mdlCompactionDiagnosticHistory = [];
    }
    if (window.isPaused) window.togglePause();
  });
  await page.locator('[data-view="view-terminal"]').click();
  await page.locator("#terminal-log").waitFor({ state: "attached", timeout: 10000 });
  return arm;
}

async function applicationSnapshot(arm, elapsedMs) {
  const includeGraphDiagnostics = elapsedMs <= SAMPLE_INTERVAL_MS ||
    elapsedMs >= OBSERVATION_MS - SAMPLE_INTERVAL_MS * 2;
  return arm.page.evaluate((includeGraphDiagnostics) => {
    const oct = window.Octopus;
    const graph = oct?.graph;
    const terminal = document.getElementById("terminal-log");
    const probe = window.__runtimeProbe || { lags: [] };
    const recent = (probe.lags || []).slice(-150);
    const sorted = [...recent].sort((a, b) => a - b);
    const p95Index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
    const active = window.Profiler?.getActiveProcesses?.() || [];
    const history = window.Profiler?.getRecentHistory?.() || [];
    const graphMetadataDiagnostics = includeGraphDiagnostics && graph?.nodes
      ? (() => {
          const counts = {
            total: 0,
            certified: 0,
            incomplete: 0,
            missingCertificate: 0,
            flags32: 0,
            flags64: 0,
            flags128: 0,
            core: 0,
            nonEmptyStructuredVerbs: 0,
            missingSdr: 0,
            modalityMismatch: 0,
            likelySentenceScaffoldFlag64: 0,
            likelyPlaceholderFlag64: 0,
            protectedByMergeGate: 0,
            eligibleByMergeGate: 0
          };
          const placeholderPattern = /^(bridge_|rule_|chr_|syn_|macro_|bit_|oct_|swarm_|hive_|rel_|prop_|fact_|test_|file:|affordance:|conflict:|ctx_|obj_|chunk_|dim_|mock_|ltl_)/i;
          for (const node of graph.nodes.values()) {
            counts.total++;
            const flags = Number(node?.flags) || 0;
            const label = typeof node?.lbl === "string" ? node.lbl : "";
            if (node?.mergeMetadataComplete === true) counts.certified++;
            else if (node?.mergeMetadataComplete === false) counts.incomplete++;
            else counts.missingCertificate++;
            if ((flags & 32) !== 0) counts.flags32++;
            if ((flags & 64) !== 0) {
              counts.flags64++;
              const sentenceScaffold =
                node?.isCore !== true &&
                !label.startsWith("macro_") &&
                !label.startsWith("syn_") &&
                !label.startsWith("bit_") &&
                !label.startsWith("oct_") &&
                !label.startsWith("swarm_") &&
                !label.startsWith("hive_") &&
                !label.startsWith("rel_") &&
                !label.startsWith("prop_") &&
                !label.startsWith("fact_") &&
                !label.startsWith("test_") &&
                !label.startsWith("file:") &&
                !label.startsWith("[abstract") &&
                !label.startsWith("[axiom") &&
                (label.split("_").length > 3 || (label.length > 50 && label.includes(" ")));
              if (sentenceScaffold) counts.likelySentenceScaffoldFlag64++;
              if (placeholderPattern.test(label) || /^[0-9a-z]{5,16}$/i.test(label) || label === String(node?.id)) {
                counts.likelyPlaceholderFlag64++;
              }
            }
            if ((flags & 128) !== 0) counts.flags128++;
            if (node?.isCore === true) counts.core++;
            if (Array.isArray(node?.structuredVerbs) && node.structuredVerbs.length > 0) {
              counts.nonEmptyStructuredVerbs++;
            }
            if (!node?.sdr) counts.missingSdr++;
            if (node?.modality !== undefined && node?.sdr?.modality !== undefined &&
                node.modality !== node.sdr.modality) counts.modalityMismatch++;
            const protectedByGate = typeof graph._isProtectedOrStructured === "function"
              ? graph._isProtectedOrStructured(node)
              : null;
            if (protectedByGate === true) counts.protectedByMergeGate++;
            else if (protectedByGate === false) counts.eligibleByMergeGate++;
          }
          return counts;
        })()
      : null;
    const mdlRuntime = graph ? {
      totalMdlBitsSaved: graph.totalMdlBitsSaved ?? null,
      lastMdlBitsSaved: graph.lastMdlBitsSaved ?? null,
      totalCompactedNodes: graph.totalCompactedNodes ?? null,
      structuralCompactionRatio: graph.structuralCompactionRatio ?? null,
      isCompressing: graph._isCompressing ?? null,
      isStateImporting: graph._isStateImporting ?? null
    } : null;
    return {
      graphMetadataDiagnostics,
      mdlRuntime,
      mdlCompactionDiagnosticHistory: includeGraphDiagnostics && Array.isArray(graph?.mdlCompactionDiagnosticHistory)
        ? graph.mdlCompactionDiagnosticHistory.slice(-96)
        : null,
      lastMdlCompactionDiagnostics: includeGraphDiagnostics
        ? (graph?.lastMdlCompactionDiagnostics || null)
        : null,
      statusText: document.getElementById("ui-sys-text")?.textContent || "",
      appState: oct?.state || null,
      booted: oct?._booted === true,
      paused: Boolean(window.isPaused),
      generation: oct?.generation ?? null,
      mutations: oct?.mutations ?? null,
      graphNodes: oct?.graph?.nodes?.size ?? null,
      graphNodeIds: oct?.graph?.nodeIds?.length ?? null,
      activeGraphNodes: oct?.graph?.activeNodeSet?.size ?? null,
      curiosity: oct?.curiosity ?? null,
      coherence: oct?.coherence ?? null,
      preservation: oct?.preservation ?? null,
      boredom: oct?.boredom ?? null,
      entropy: oct?.entropy ?? null,
      fitness: oct?.fitness ?? null,
      vmStress: window.VM?.stress ?? null,
      activeProcessCount: active.length,
      activeProcesses: active.slice(0, 10).map(p => ({
        label: p.label, elapsedSeconds: p.elapsedSeconds, isStalling: p.isStalling,
        isWarning: p.isWarning, detail: typeof p.detail === "string" ? p.detail.slice(0, 240) : p.detail
      })),
      recentHistory: history.slice(0, 8).map(p => ({
        label: p.label, duration: p.duration, endedAt: p.endedAt,
        detail: typeof p.detail === "string" ? p.detail.slice(0, 240) : p.detail
      })),
      eventLoopLagP95Ms: sorted.length ? Number(sorted[p95Index].toFixed(2)) : null,
      eventLoopLagMaxMs: recent.length ? Number(Math.max(...recent).toFixed(2)) : null,
      terminalLineCount: terminal?.children?.length ?? 0,
      terminalTail: (terminal?.innerText || "").slice(-10000),
      dialogueTail: (document.getElementById("dialogue-log")?.innerText || "").slice(-5000)
    };
  }, includeGraphDiagnostics);
}

async function getCdpMetrics(arm) {
  const response = await arm.cdp.send("Performance.getMetrics");
  const metrics = Object.fromEntries(response.metrics.map(item => [item.name, item.value]));
  const heap = await arm.cdp.send("Runtime.getHeapUsage").catch(() => null);
  return {
    taskDurationSeconds: metrics.TaskDuration ?? null,
    scriptDurationSeconds: metrics.ScriptDuration ?? null,
    layoutDurationSeconds: metrics.LayoutDuration ?? null,
    styleRecalcDurationSeconds: metrics.RecalcStyleDuration ?? null,
    jsHeapUsedMb: metrics.JSHeapUsedSize === undefined ? null : Number((metrics.JSHeapUsedSize / 1048576).toFixed(1)),
    jsHeapTotalMb: metrics.JSHeapTotalSize === undefined ? null : Number((metrics.JSHeapTotalSize / 1048576).toFixed(1)),
    runtimeHeapUsedMb: heap ? Number((heap.usedSize / 1048576).toFixed(1)) : null,
    runtimeHeapTotalMb: heap ? Number((heap.totalSize / 1048576).toFixed(1)) : null
  };
}

async function sendPrompt(arm, prompt, observationStart) {
  const page = arm.page;
  const before = await page.locator("#dialogue-log").evaluate(element => element.children.length).catch(() => 0);
  const started = Date.now();
  const record = {
    id: prompt.id, text: prompt.text, scheduledAtMs: prompt.atMs,
    sentAt: started, responseMs: null, response: null, timedOut: false, error: null
  };
  arm.prompts.push(record);
  try {
    await page.locator('[data-view="view-dialogue"]').click();
    await page.locator("#user-input").fill(prompt.text, { timeout: 10000 });
    await page.locator("#btn-send").click();
    await page.waitForFunction(
      beforeCount => {
        const log = document.getElementById("dialogue-log");
        return log && log.children.length >= beforeCount + 2;
      },
      before,
      { timeout: 50000 }
    );
    record.responseMs = Date.now() - started;
    record.response = await page.locator("#dialogue-log").innerText().then(text => text.slice(-5000));
  } catch (error) {
    record.timedOut = true;
    record.error = String(error).slice(0, 1500);
    record.responseMs = Date.now() - started;
    record.response = await page.locator("#dialogue-log").innerText().catch(() => "").then(text => text.slice(-5000));
  } finally {
    await page.locator('[data-view="view-terminal"]').click().catch(() => {});
    record.completedAtMs = Date.now() - observationStart;
  }
}

async function sampleArm(arm, elapsedMs) {
  const [app, cdp] = await Promise.all([applicationSnapshot(arm, elapsedMs), getCdpMetrics(arm)]);
  const now = Date.now();
  const previous = arm.samples.length ? arm.samples[arm.samples.length - 1] : null;
  const elapsedSec = previous ? (now - previous.timestamp) / 1000 : null;
  const cpu = previous && Number.isFinite(previous.cdp.taskDurationSeconds) &&
    Number.isFinite(cdp.taskDurationSeconds) && elapsedSec > 0
    ? Number((((cdp.taskDurationSeconds - previous.cdp.taskDurationSeconds) / elapsedSec) * 100).toFixed(1))
    : null;
  const sample = {
    elapsedMs, timestamp: now, app, cdp,
    mainThreadTaskCpuPercent: cpu,
    chromiumProcessTree: processTreeStats(arm.server.process().pid)
  };
  arm.samples.push(sample);
  if (arm.samples.length === 1 || arm.samples.length % 2 === 0) {
    arm.terminalSnapshots.push({ elapsedMs, tail: app.terminalTail });
  }
  return sample;
}

async function closeArm(arm) {
  if (!arm) return;
  await arm.context.close().catch(() => {});
  await arm.browser.close().catch(() => {});
  await arm.server.close().catch(() => {});
}

async function main() {
  const startedAt = new Date().toISOString();
  const output = {
    status: "running",
    startedAt,
    observationMs: OBSERVATION_MS,
    sampleIntervalMs: SAMPLE_INTERVAL_MS,
    baselineUrl: BASELINE_URL,
    candidateUrl: CANDIDATE_URL,
    revisions: { baseline: BASELINE_SHA, candidate: CANDIDATE_SHA },
    prompts: PROMPTS,
    environment: { node: process.version, platform: process.platform, arch: process.arch, cpus: os.cpus().length, totalMemoryMb: Math.round(os.totalmem() / 1048576) },
    arms: {}
  };
  let baseline = null;
  let candidate = null;
  let failed = false;
  try {
    [baseline, candidate] = await Promise.all([
      setupArm("baseline", BASELINE_URL),
      setupArm("candidate", CANDIDATE_URL)
    ]);
    output.arms.baseline = { bootMs: baseline.bootMs };
    output.arms.candidate = { bootMs: candidate.bootMs };
    const observationStart = Date.now();
    const promptPromises = [];
    let nextPrompt = 0;
    while (Date.now() - observationStart < OBSERVATION_MS) {
      const elapsedMs = Date.now() - observationStart;
      while (nextPrompt < PROMPTS.length && elapsedMs >= PROMPTS[nextPrompt].atMs) {
        const prompt = PROMPTS[nextPrompt++];
        promptPromises.push(sendPrompt(baseline, prompt, observationStart));
        promptPromises.push(sendPrompt(candidate, prompt, observationStart));
      }
      await Promise.all([
        sampleArm(baseline, elapsedMs),
        sampleArm(candidate, elapsedMs)
      ]);
      const remaining = OBSERVATION_MS - (Date.now() - observationStart);
      if (remaining <= 0) break;
      await new Promise(resolve => setTimeout(resolve, Math.min(SAMPLE_INTERVAL_MS, remaining)));
    }
    await Promise.all(promptPromises);
    await Promise.all([
      sampleArm(baseline, OBSERVATION_MS),
      sampleArm(candidate, OBSERVATION_MS)
    ]);
    output.status = "completed";
    output.completedAt = new Date().toISOString();
    output.observationActualMs = Date.now() - observationStart;
  } catch (error) {
    failed = true;
    output.status = "failed";
    output.failure = String(error).slice(0, 4000);
    output.completedAt = new Date().toISOString();
  } finally {
    for (const [name, arm] of [["baseline", baseline], ["candidate", candidate]]) {
      if (!arm) continue;
      const taskCpu = arm.samples.map(s => s.mainThreadTaskCpuPercent).filter(Number.isFinite);
      const heaps = arm.samples.map(s => s.cdp.runtimeHeapUsedMb).filter(Number.isFinite);
      const rss = arm.samples.map(s => s.chromiumProcessTree?.rssMb).filter(Number.isFinite);
      output.arms[name] = {
        ...(output.arms[name] || {}),
        url: arm.url,
        bootMs: arm.bootMs,
        sampleCount: arm.samples.length,
        samples: arm.samples,
        terminalSnapshots: arm.terminalSnapshots,
        prompts: arm.prompts,
        consoleErrors: arm.consoleErrors,
        pageErrors: arm.pageErrors,
        requestFailures: arm.requestFailures,
        summary: {
          meanMainThreadTaskCpuPercent: taskCpu.length ? Number((taskCpu.reduce((sum, v) => sum + v, 0) / taskCpu.length).toFixed(1)) : null,
          p95MainThreadTaskCpuPercent: percentile(taskCpu, 0.95),
          peakJsHeapMb: heaps.length ? Math.max(...heaps) : null,
          medianJsHeapMb: percentile(heaps, 0.50),
          peakChromiumProcessRssMb: rss.length ? Math.max(...rss) : null,
          peakChromiumCpuPercentAverage: arm.samples.length ? Math.max(...arm.samples.map(s => s.chromiumProcessTree?.cpuPercentAverage || 0)) : null,
          maxEventLoopLagP95Ms: arm.samples.length ? Math.max(...arm.samples.map(s => s.app.eventLoopLagP95Ms || 0)) : null,
          totalConsoleErrors: arm.consoleErrors.length,
          totalPageErrors: arm.pageErrors.length,
          totalRequestFailures: arm.requestFailures.length
        }
      };
    }
    await Promise.all([closeArm(baseline), closeArm(candidate)]);
    const outputPath = resolve(process.cwd(), OUTPUT);
    await fs.mkdir(dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, JSON.stringify(output, null, 2));
    console.log(JSON.stringify({
      status: output.status,
      observationMs: output.observationActualMs || null,
      output: OUTPUT,
      baseline: output.arms.baseline?.summary || null,
      candidate: output.arms.candidate?.summary || null,
      failure: output.failure || null
    }, null, 2));
  }
  if (failed || output.status !== "completed") process.exitCode = 1;
}

await main();
