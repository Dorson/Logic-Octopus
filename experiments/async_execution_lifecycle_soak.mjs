#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { summarizeCpuProfile, summarizeDebuggerPause } from "./async_soak_cpu_profile.mjs";
import { createSchedulerBeaconCollector } from "./async_soak_scheduler_beacons.mjs";

const ROOT = process.cwd();
const APP_URL = process.env.COGNITIVE_FEED_SOAK_URL || "http://127.0.0.1:3000";
const DURATION_MS = Math.max(60_000, Number(process.env.COGNITIVE_FEED_SOAK_MS || 300_000));
const SAMPLE_INTERVAL_MS = Math.max(1_000, Number(process.env.COGNITIVE_FEED_SAMPLE_MS || 10_000));
const READY_TIMEOUT_MS = Math.max(30_000, Number(process.env.COGNITIVE_FEED_READY_TIMEOUT_MS || 120_000));
const PAGE_EVALUATE_TIMEOUT_MS = Math.max(2_000, Number(process.env.COGNITIVE_FEED_PAGE_EVALUATE_TIMEOUT_MS || 45_000));
const REPORT_PATH = path.join(ROOT, "artifacts/async-execution-lifecycle/cognitive-feed-soak.json");
const FAILURE_SCREENSHOT_PATH = path.join(ROOT, "artifacts/async-execution-lifecycle/cognitive-feed-soak-timeout.png");

let server = null;
let browser = null;
let page = null;
let cdpSession = null;
let cpuProfilerStarted = false;
let cpuProfilerStopped = false;
let debuggerEnabled = false;
let debuggerPauseAttempted = false;
let taskBeaconCollector = null;
let taskBeaconInstrumentation = null;

async function captureDebuggerPause(reason) {
  if (!cdpSession || !debuggerEnabled || debuggerPauseAttempted) return false;
  debuggerPauseAttempted = true;

  let resolvePaused;
  const pausedEvent = new Promise(resolve => { resolvePaused = resolve; });
  const listener = event => resolvePaused(event);
  cdpSession.on("Debugger.paused", listener);

  let paused = null;
  let captureError = null;
  try {
    await withTimeout(
      () => cdpSession.send("Debugger.pause"),
      3_000,
      "CDP debugger pause request"
    );
    paused = await withTimeout(
      () => pausedEvent,
      5_000,
      "CDP debugger paused event"
    );
    // Persist the stack before attempting resume. A resume failure must never
    // erase the most valuable diagnostic from this timeout.
    report.debuggerPauseDiagnostics = {
      ...summarizeDebuggerPause(paused),
      captureReason: reason,
      capturedAt: new Date().toISOString(),
    };

    // While V8 is paused, inspect lexical locals in KnowledgeManager.ingestAsync.
    // This differentiates runnable backlog from concurrency-deferred work,
    // which is essential when diagnosing a producer blocked by backpressure.
    const topFrame = paused?.callFrames?.[0];
    if (topFrame?.callFrameId) {
      try {
        const expression = `JSON.stringify((() => {
          const batcher = typeof BitIntel !== "undefined" ? BitIntel.batcher : null;
          return {
            chunkIndex: typeof cIdx === "number" ? cIdx : null,
            totalChunks: typeof totalChunks === "number" ? totalChunks : null,
            chunkSize: typeof chunkSz === "number" ? chunkSz : null,
            batcher: batcher ? {
              queueDepth: Number.isFinite(batcher.queueDepth) ? batcher.queueDepth : null,
              runnableQueueDepth: Number.isFinite(batcher.runnableQueueDepth) ? batcher.runnableQueueDepth : null,
              runnableTasks: Number.isFinite(batcher.q?.length) ? batcher.q.length : null,
              deferredAsyncTasks: Number.isFinite(batcher.asyncWaitQueue?.length) ? batcher.asyncWaitQueue.length : null,
              bitOperations: Number.isFinite(batcher.bitOpQueue?.length) ? batcher.bitOpQueue.length : null,
              activeAsyncCount: Number.isFinite(batcher.activeAsyncCount) ? batcher.activeAsyncCount : null,
              maxConcurrentAsync: Number.isFinite(batcher.maxConcurrentAsync) ? batcher.maxConcurrentAsync : null,
              running: Boolean(batcher.running),
              isProcessing: Boolean(batcher.isProcessing),
              frames: Number.isFinite(batcher.stats?.frames) ? batcher.stats.frames : null
            } : null
          };
        })())`;
        const frameState = await withTimeout(
          () => cdpSession.send("Debugger.evaluateOnCallFrame", {
            callFrameId: topFrame.callFrameId,
            expression,
            returnByValue: true,
            silent: true
          }),
          1_500,
          "CDP paused ingestion-frame state"
        );
        report.debuggerPauseDiagnostics.pausedFrameState =
          frameState?.result?.value ?? frameState?.exceptionDetails?.text ?? null;
      } catch (error) {
        report.debuggerPauseDiagnostics.pausedFrameStateError =
          error?.stack || error?.message || String(error);
      }
    }
  } catch (error) {
    captureError = error?.stack || error?.message || String(error);
    if (!report.debuggerPauseDiagnostics) {
      report.debuggerPauseDiagnostics = {
        captureReason: reason,
        capturedAt: new Date().toISOString(),
        captureError,
      };
    } else {
      report.debuggerPauseDiagnostics.captureError = captureError;
    }
  } finally {
    cdpSession.off("Debugger.paused", listener);
  }

  // A pause command can still be in flight after its Node-side timeout. Try a
  // best-effort resume independently, but retain any stack already captured.
  try {
    await withTimeout(
      () => cdpSession.send("Debugger.resume"),
      3_000,
      "CDP debugger resume"
    );
  } catch (error) {
    const resumeError = error?.stack || error?.message || String(error);
    report.debuggerPauseDiagnostics = {
      ...(report.debuggerPauseDiagnostics || {
        captureReason: reason,
        capturedAt: new Date().toISOString(),
      }),
      resumeError,
    };
  }

  return Boolean(paused);
}

async function stopCpuProfiler(reason) {
  if (!cdpSession || !cpuProfilerStarted || cpuProfilerStopped) return;
  try {
    const result = await withTimeout(
      () => cdpSession.send("Profiler.stop"),
      10_000,
      "CDP CPU profile stop"
    );
    cpuProfilerStopped = true;
    report.cpuProfileDiagnostics = {
      ...(summarizeCpuProfile(result.profile)),
      captureReason: reason,
      samplingIntervalUs: 10_000,
    };
  } catch (error) {
    report.cpuProfileDiagnostics = {
      captureReason: reason,
      samplingIntervalUs: 10_000,
      profilerStopError: error?.stack || error?.message || String(error),
    };
  }
}
const serverOutput = [];
const pageErrors = [];
const consoleErrors = [];
const samples = [];
const report = {
  status: "FAIL",
  testType: "full Logic Octopus application cognitive-feed soak",
  appUrl: APP_URL,
  durationTargetMs: DURATION_MS,
  sampleIntervalMs: SAMPLE_INTERVAL_MS,
  pageEvaluateTimeoutMs: PAGE_EVALUATE_TIMEOUT_MS,
  generatedAt: null,
  failures: [],
  pageErrors,
  consoleErrors,
  serverOutput,
  samples,
};

function rememberServerOutput(chunk) {
  const value = String(chunk || "").trim();
  if (!value) return;
  serverOutput.push(value);
  if (serverOutput.length > 80) serverOutput.shift();
}
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
function withTimeout(task, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms; Chromium page execution may be blocked.`));
    }, ms);
    Promise.resolve()
      .then(task)
      .then(
        value => {
          clearTimeout(timer);
          resolve(value);
        },
        error => {
          clearTimeout(timer);
          reject(error);
        }
      );
  });
}
async function closeWithin(label, task, timeoutMs) {
  try {
    await withTimeout(task, timeoutMs, label);
  } catch (error) {
    report.failures.push({
      stage: "browser teardown",
      message: error?.stack || error?.message || String(error),
    });
  }
}
async function startApplicationServer() {
  server = spawn("npm", ["run", "dev"], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: "development" },
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout?.on("data", rememberServerOutput);
  server.stderr?.on("data", rememberServerOutput);
  server.on("error", error => report.failures.push({
    stage: "application server",
    message: error?.stack || error?.message || String(error),
  }));

  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error("The application server exited before becoming ready. " + serverOutput.slice(-8).join(" | "));
    }
    try {
      const response = await fetch(APP_URL, { redirect: "manual" });
      if (response.status >= 200 && response.status < 500) return;
    } catch {}
    await delay(250);
  }
  throw new Error("The application server did not become ready within 90 seconds.");
}
async function stopApplicationServer() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  try {
    if (process.platform !== "win32" && server.pid) process.kill(-server.pid, "SIGTERM");
    else server.kill("SIGTERM");
  } catch {
    try { server.kill("SIGTERM"); } catch {}
  }
  await Promise.race([
    new Promise(resolve => server.once("exit", resolve)),
    delay(3_000),
  ]);
  if (server.exitCode === null && server.signalCode === null) {
    try {
      if (process.platform !== "win32" && server.pid) process.kill(-server.pid, "SIGKILL");
      else server.kill("SIGKILL");
    } catch {}
  }
}
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p / 100 * sorted.length) - 1));
  return Number(sorted[index].toFixed(1));
}
function summarizeFeed(lines, startAt, endAt, selfAwarenessEvents = []) {
  const normalized = lines.map(item =>
    item.text.replace(/\d+(?:\.\d+)?/g, "#").replace(/\s+/g, " ").trim().toLowerCase()
  );
  const unique = new Set(normalized);
  const timeoutStarts = new Map();
  const recoveryMs = [];
  let timeoutCount = 0;
  let lateSettlementCount = 0;
  let perseverationInterventionCount = 0;
  let perseverationRecoveryCount = 0;
  let unresolvedRecoveryWarningCount = 0;
  let repeatedInterventionWithoutRecovery = false;
  let recoveryWithoutIntervention = false;
  let perseverationEpisodePending = false;
  const perseverationTimeline = [];
  const recoveryLatencyMs = [];

  for (const item of lines) {
    const isIntervention = /SelfAwareness: (?:Persistent cognitive attractor detected|Cognitive Perseveration Detected)/i.test(item.text);
    const isRecovery = /SelfAwareness: Workspace divergence observed after de-trapping.*detector rearmed/i.test(item.text);
    const isUnresolvedWarning = /SelfAwareness: De-trapping recovery not yet observed/i.test(item.text);

    if (isIntervention) {
      if (perseverationEpisodePending) repeatedInterventionWithoutRecovery = true;
      perseverationEpisodePending = true;
      perseverationInterventionCount++;
      perseverationTimeline.push({ ts: item.ts, type: "intervention", message: item.text });
    } else if (isRecovery) {
      if (!perseverationEpisodePending) recoveryWithoutIntervention = true;
      perseverationEpisodePending = false;
      perseverationRecoveryCount++;
      const lastIntervention = [...perseverationTimeline].reverse().find(event => event.type === "intervention");
      if (lastIntervention) recoveryLatencyMs.push(item.ts - lastIntervention.ts);
      perseverationTimeline.push({ ts: item.ts, type: "recovery", message: item.text });
    } else if (isUnresolvedWarning) {
      unresolvedRecoveryWarningCount++;
      perseverationTimeline.push({ ts: item.ts, type: "unresolved-warning", message: item.text });
    }

    const timeout = item.text.match(/timed out after \d+ms; original execution remains in-flight \((\d+)\)/i);
    if (timeout) {
      timeoutCount++;
      timeoutStarts.set(timeout[1], item.ts);
    }
    const settled = item.text.match(/execution #(\d+) (?:settled|rejected) after timeout/i);
    if (settled) {
      lateSettlementCount++;
      const startedAt = timeoutStarts.get(settled[1]);
      if (startedAt !== undefined) recoveryMs.push(item.ts - startedAt);
    }
  }

  // UI intentionally deduplicates messages; use the pre-UI event stream for
  // episode counts so repeated interventions cannot disappear from the audit.
  if (selfAwarenessEvents.length) {
    perseverationInterventionCount = 0;
    perseverationRecoveryCount = 0;
    unresolvedRecoveryWarningCount = 0;
    repeatedInterventionWithoutRecovery = false;
    recoveryWithoutIntervention = false;
    perseverationEpisodePending = false;
    perseverationTimeline.length = 0;
    recoveryLatencyMs.length = 0;

    for (const item of selfAwarenessEvents) {
      const isIntervention = /SelfAwareness: (?:Persistent cognitive attractor detected|Cognitive Perseveration Detected)/i.test(item.text);
      const isRecovery = /SelfAwareness: Workspace divergence observed after de-trapping.*detector rearmed/i.test(item.text);
      const isUnresolvedWarning = /SelfAwareness: De-trapping recovery not yet observed/i.test(item.text);
      if (isIntervention) {
        if (perseverationEpisodePending) repeatedInterventionWithoutRecovery = true;
        perseverationEpisodePending = true;
        perseverationInterventionCount++;
        perseverationTimeline.push({ ts: item.ts, type: "intervention", message: item.text });
      } else if (isRecovery) {
        if (!perseverationEpisodePending) recoveryWithoutIntervention = true;
        perseverationEpisodePending = false;
        perseverationRecoveryCount++;
        const lastIntervention = [...perseverationTimeline].reverse().find(event => event.type === "intervention");
        if (lastIntervention) recoveryLatencyMs.push(item.ts - lastIntervention.ts);
        perseverationTimeline.push({ ts: item.ts, type: "recovery", message: item.text });
      } else if (isUnresolvedWarning) {
        unresolvedRecoveryWarningCount++;
        perseverationTimeline.push({ ts: item.ts, type: "unresolved-warning", message: item.text });
      }
    }
  }

  const timestamps = lines.map(item => item.ts).sort((a, b) => a - b);
  const gaps = [];
  let cursor = startAt;
  for (const ts of timestamps) {
    gaps.push(Math.max(0, ts - cursor));
    cursor = ts;
  }
  gaps.push(Math.max(0, endAt - cursor));
  return {
    addedLines: lines.length,
    uniqueNormalizedLines: unique.size,
    repetitionRatio: lines.length ? Number((1 - unique.size / lines.length).toFixed(4)) : 0,
    linesPerMinute: Number((lines.length / Math.max(1, (endAt - startAt) / 60_000)).toFixed(2)),
    maxFeedSilenceMs: gaps.length ? Math.max(...gaps) : endAt - startAt,
    timeoutCount,
    lateSettlementCount,
    timeoutIdsStillUnsettled: [...timeoutStarts.keys()].filter(id =>
      !lines.some(item => new RegExp("execution #" + id + " (?:settled|rejected) after timeout", "i").test(item.text))
    ),
    recoveryLatencyP50Ms: percentile(recoveryMs, 50),
    recoveryLatencyP95Ms: percentile(recoveryMs, 95),
    selfAwareness: {
      interventionCount: perseverationInterventionCount,
      recoveryCount: perseverationRecoveryCount,
      unresolvedWarningCount: unresolvedRecoveryWarningCount,
      openEpisodeAtEnd: perseverationEpisodePending,
      repeatedInterventionWithoutRecovery,
      recoveryWithoutIntervention,
      recoveryLatencyP50Ms: percentile(recoveryLatencyMs, 50),
      recoveryLatencyP95Ms: percentile(recoveryLatencyMs, 95),
      timeline: perseverationTimeline.slice(-30),
    },
    recentLines: lines.slice(-20).map(item => item.text),
  };
}

try {
  await startApplicationServer();
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(READY_TIMEOUT_MS);
  page.on("pageerror", error => pageErrors.push(error?.stack || error?.message || String(error)));
  page.on("console", message => {
    if (message.type() !== "error") return;
    const value = message.text();
    if (!/WebSocket|ERR_CONNECTION_REFUSED|favicon\.ico/i.test(value)) consoleErrors.push(value);
  });

  const navigationStartedAt = Date.now();
  const response = await page.goto(APP_URL, { waitUntil: "domcontentloaded", timeout: READY_TIMEOUT_MS });
  if (!response?.ok()) throw new Error("Application returned HTTP " + (response?.status() ?? "no response"));
  await page.waitForFunction(() => Boolean(
    window.Octopus && window.Octopus._booted && window.Octopus.scheduler && window.Octopus.governor
  ), { timeout: READY_TIMEOUT_MS });
  const bootTimeMs = Date.now() - navigationStartedAt;
  await page.waitForFunction(
    () => {
      const terminal = document.getElementById("terminal-log");
      return Boolean(terminal && terminal.querySelector(".t-msg"));
    },
    null,
    { timeout: READY_TIMEOUT_MS }
  );

  // Receive scheduler start/end events outside the renderer. The HTTP listener
  // remains live even when a synchronous task blocks Chromium's main thread.
  taskBeaconCollector = await createSchedulerBeaconCollector();
  taskBeaconInstrumentation = await withTimeout(
    () => page.evaluate(async (beaconUrl) => {
      const tasks = Array.isArray(window.Octopus?.scheduler?.tasks)
        ? window.Octopus.scheduler.tasks
        : [];
      let sequence = 0;
      let wrapped = 0;
      let heartbeatSequence = 0;
      const send = (phase, taskName, executionId, detail = null) => {
        try {
          const payload = JSON.stringify({
            phase,
            task: String(taskName || "unknown"),
            executionId,
            pageTimestamp: Date.now(),
            detail: detail ? String(detail).slice(0, 300) : null,
          });
          // sendBeacon queues the request before the task body runs. It is not
          // awaited, so it cannot change task scheduling or execution order.
          const queued = navigator.sendBeacon(beaconUrl, payload);
          if (!queued) {
            void fetch(beaconUrl, {
              method: "POST",
              mode: "no-cors",
              keepalive: true,
              body: payload,
            }).catch(() => {});
          }
        } catch {}
      };

      // A low-frequency event-loop heartbeat runs outside the scheduler. If
      // tasks all report completion but this stops, the renderer is blocked in
      // an event/timer callback or other work not owned by AutonomousScheduler.
      const heartbeatTimer = setInterval(() => {
        send("heartbeat", "eventLoop", "hb-" + (++heartbeatSequence));
      }, 250);
      window.__logicOctopusSoakHeartbeatTimer = heartbeatTimer;

      for (const task of tasks) {
        if (!task || typeof task.executeFn !== "function" || task.__soakTaskBeaconWrapped) continue;
        const original = task.executeFn;
        const taskName = String(task.name || "unnamed");
        task.executeFn = function(...args) {
          const executionId = ++sequence;
          send("start", taskName, executionId);
          let result;
          try {
            result = original.apply(this, args);
          } catch (error) {
            send("throw", taskName, executionId, error?.message || error);
            throw error;
          }

          if (result && typeof result.then === "function") {
            return result.then(
              value => {
                send("end", taskName, executionId);
                return value;
              },
              error => {
                send("reject", taskName, executionId, error?.message || error);
                throw error;
              },
            );
          }

          send("end", taskName, executionId);
          return result;
        };
        task.__soakTaskBeaconWrapped = true;
        wrapped++;
      }

      // Some autonomic task paths detach tool calls instead of awaiting them.
      // Instrument the shared tool dispatcher so those executions still appear.
      const { ToolForge } = await import("/src/ToolForge.js");
      if (ToolForge && !ToolForge.__soakToolBeaconWrapped) {
        const originalUse = ToolForge.use;
        ToolForge.use = function(name, args, options) {
          const executionId = ++sequence;
          const taskName = "tool:" + String(name || "unknown");
          const detail = typeof args === "string" ? args.slice(0, 240) : "";
          send("start", taskName, executionId, detail);
          let result;
          try {
            result = originalUse.call(this, name, args, options);
          } catch (error) {
            send("throw", taskName, executionId, error?.message || error);
            throw error;
          }
          return Promise.resolve(result).then(
            value => {
              send("end", taskName, executionId);
              return value;
            },
            error => {
              send("reject", taskName, executionId, error?.message || error);
              throw error;
            },
          );
        };
        ToolForge.__soakToolBeaconWrapped = true;
      }

      const { VFS } = await import("/src/vfs.js");
      if (VFS && !VFS.__soakListBeaconWrapped) {
        const originalList = VFS.list;
        VFS.list = function(prefix = "/") {
          const executionId = ++sequence;
          const taskName = "vfs:list";
          send("start", taskName, executionId, String(prefix).slice(0, 240));
          try {
            const result = originalList.call(this, prefix);
            send("end", taskName, executionId, "items=" + (Array.isArray(result) ? result.length : "unknown"));
            return result;
          } catch (error) {
            send("throw", taskName, executionId, error?.message || error);
            throw error;
          }
        };
        VFS.__soakListBeaconWrapped = true;
      }

      return {
        taskCount: tasks.length,
        wrappedTaskCount: wrapped,
        eventLoopHeartbeatIntervalMs: 250,
        taskNames: tasks.map(task => String(task?.name || "unnamed")),
        toolDispatcherWrapped: Boolean(ToolForge?.__soakToolBeaconWrapped),
        vfsListWrapped: Boolean(VFS?.__soakListBeaconWrapped),
        beaconUrl: beaconUrl.replace(/:\d+\//, "/[port]/"),
      };
    }, taskBeaconCollector.url),
    PAGE_EVALUATE_TIMEOUT_MS,
    "install scheduler task beacons"
  );

  await withTimeout(
    () => page.evaluate(async () => {
    const [processModule, vmModule, busModule, uiModule] = await Promise.all([
      import("/src/core/ProcessManager.js"),
      import("/src/core/VM.js"),
      import("/src/core/bus.js"),
      import("/src/UI.js"),
    ]);
    const container = document.getElementById("terminal-log");
    if (!container) throw new Error("The live cognitive terminal was not found.");
    const state = { added: [], totalObserved: 0, selfAwarenessEvents: [] };
    const unsubscribeSelfAwareness = busModule.bus.on("SYS_LOG", payload => {
      const message = String(payload?.msg || "");
      if (/SelfAwareness: (?:Persistent cognitive attractor detected|Workspace divergence observed after de-trapping|De-trapping recovery not yet observed)/i.test(message)) {
        state.selfAwarenessEvents.push({ ts: Date.now(), text: message });
      }
    });
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          const messageNode = node.matches?.(".t-msg") ? node : node.querySelector?.(".t-msg");
          const text = (messageNode?.textContent || "").trim();
          if (!text) continue;
          state.added.push({ ts: Date.now(), text });
          state.totalObserved++;
        }
      }
    });
    observer.observe(container, { childList: true });
    window.__logicOctopusSoak = {
      observer,
      state,
      sample() {
        const agent = window.Octopus;
        const scheduler = agent?.scheduler?.getMetrics?.() || {};
        const tasks = Array.isArray(scheduler.tasks) ? scheduler.tasks : [];
        const governor = agent?.governor?.getStatus?.() || {};
        const process = processModule.processManager?.getTelemetry?.() || {};
        const vm = vmModule.VM;
        const awareness = agent?.reasoning?.selfAwareness || null;
        const interplayLog = agent?.cognition?.interplayEngine?.getInterplayLogMetrics?.() || null;
        const workspaceLog = agent?.workingMemory?.octetSpace?.workspaceLogCoalescer?.getMetrics?.() || null;
        const uiFeedDedupe = uiModule.UI?.getFeedDedupeMetrics?.() || null;
        const addedLines = state.added.splice(0);
        const selfAwarenessEvents = state.selfAwarenessEvents.splice(0);
        return {
          at: Date.now(),
          addedLines,
          selfAwarenessEvents,
          feedDomChildren: container.childElementCount,
          scheduler: {
            taskCount: scheduler.taskCount ?? tasks.length,
            totalExecuted: scheduler.totalExecuted ?? 0,
            totalExecutionTimeMs: scheduler.totalExecutionTimeMs ?? 0,
            inFlightCount: tasks.filter(task => task.inFlight).length,
            inFlightTasks: tasks.filter(task => task.inFlight).map(task => task.name),
          },
          governor: {
            iyr: governor.iyr ?? null,
            totalInferences: governor.totalInferences ?? null,
            totalYields: governor.totalYields ?? null,
            totalNoOpsInjected: governor.totalNoOpsInjected ?? null,
            totalStateResetsInjected: governor.totalStateResetsInjected ?? null,
          },
          processManager: {
            activeProcessCount: process.activePids?.length ?? null,
            activePids: process.activePids || [],
            currentRunningPid: process.currentRunningPid ?? null,
          },
          vm: {
            activeAsyncCount: vm?.activeAsyncCount ?? null,
            queueLength: vm?.q?.length ?? null,
            asyncWaitQueueLength: vm?.asyncWaitQueue?.length ?? null,
            stress: vm?.stress ?? null,
          },
          agent: {
            state: agent?.state ?? null,
            graphNodes: agent?.graph?.nodes?.size ?? null,
          },
          interplayLog,
          workspaceLog,
          uiFeedDedupe,
          selfAwareness: {
            interventionCount: awareness?.perseverationInterventionCount ?? null,
            recoveryCount: awareness?.perseverationRecoveryCount ?? null,
            unresolvedWarningCount: awareness?.recoveryUnresolvedWarningCount ?? null,
            recoveryPending: awareness ? Boolean(awareness.recoveryPending) : null,
            recoverySamples: awareness?.recoverySamples ?? null,
            recoveryDivergenceStreak: awareness?.recoveryDivergenceStreak ?? null,
          },
          usedHeapBytes: performance.memory?.usedJSHeapSize ?? null,
        };
      },
      stop() {
        observer.disconnect();
        unsubscribeSelfAwareness();
        if (window.__logicOctopusSoakHeartbeatTimer) {
          clearInterval(window.__logicOctopusSoakHeartbeatTimer);
          window.__logicOctopusSoakHeartbeatTimer = null;
        }
      },
    };
    }),
    PAGE_EVALUATE_TIMEOUT_MS,
    "install cognitive-feed observers"
  );

  const startAt = Date.now();
  const first = await withTimeout(
    () => page.evaluate(() => window.__logicOctopusSoak.sample()),
    PAGE_EVALUATE_TIMEOUT_MS,
    "initial cognitive-feed sample"
  );
  samples.push({ elapsedMs: 0, ...first });
  const baselineExecuted = first.scheduler.totalExecuted;
  let latestExecuted = baselineExecuted;

  // Profile from Node/CDP so renderer stacks remain available when page.evaluate
  // is blocked by a synchronous main-thread workload.
  try {
    cdpSession = await page.context().newCDPSession(page);
    await cdpSession.send("Debugger.enable");
    debuggerEnabled = true;
    await cdpSession.send("Profiler.enable");
    await cdpSession.send("Profiler.setSamplingInterval", { interval: 10_000 });
    await cdpSession.send("Profiler.start");
    cpuProfilerStarted = true;
    report.cpuProfiler = {
      enabled: true,
      samplingIntervalUs: 10_000,
      startedAt: new Date().toISOString(),
    };
  } catch (error) {
    report.cpuProfiler = {
      enabled: false,
      error: error?.stack || error?.message || String(error),
    };
  }
  let maxInFlight = first.scheduler.inFlightCount;
  let maxActiveAsync = first.vm.activeAsyncCount;
  let maxQueueLength = first.vm.queueLength;
  let maxAsyncWaitQueueLength = first.vm.asyncWaitQueueLength;
  let maxUsedHeapBytes = first.usedHeapBytes;
  const allLines = [...first.addedLines];
  const allSelfAwarenessEvents = [...(first.selfAwarenessEvents || [])];

  while (Date.now() - startAt < DURATION_MS) {
    const remaining = DURATION_MS - (Date.now() - startAt);
    // Keep the sampling clock in Node: a frozen Chromium page timer must not
    // prevent the independent page-evaluation watchdog from ever running.
    await delay(Math.min(SAMPLE_INTERVAL_MS, remaining));
    const sample = await withTimeout(
      () => page.evaluate(() => window.__logicOctopusSoak.sample()),
      PAGE_EVALUATE_TIMEOUT_MS,
      `cognitive-feed sample ${samples.length + 1}`
    );
    samples.push({ elapsedMs: Date.now() - startAt, ...sample });
    if (sample.addedLines.length) allLines.push(...sample.addedLines);
    if (sample.selfAwarenessEvents?.length) allSelfAwarenessEvents.push(...sample.selfAwarenessEvents);
    latestExecuted = sample.scheduler.totalExecuted;
    maxInFlight = Math.max(maxInFlight, sample.scheduler.inFlightCount);
    if (sample.vm.activeAsyncCount !== null) maxActiveAsync = Math.max(maxActiveAsync ?? 0, sample.vm.activeAsyncCount);
    if (sample.vm.queueLength !== null) maxQueueLength = Math.max(maxQueueLength ?? 0, sample.vm.queueLength);
    if (sample.vm.asyncWaitQueueLength !== null) maxAsyncWaitQueueLength = Math.max(maxAsyncWaitQueueLength ?? 0, sample.vm.asyncWaitQueueLength);
    if (sample.usedHeapBytes !== null) maxUsedHeapBytes = Math.max(maxUsedHeapBytes ?? 0, sample.usedHeapBytes);
  }

  const endAt = Date.now();
  const finalSample = await withTimeout(
    () => page.evaluate(() => {
      window.__logicOctopusSoak.stop();
      return window.__logicOctopusSoak.sample();
    }),
    PAGE_EVALUATE_TIMEOUT_MS,
    "final cognitive-feed sample"
  );
  await stopCpuProfiler("completed");
  if (finalSample.addedLines.length) allLines.push(...finalSample.addedLines);
  if (finalSample.selfAwarenessEvents?.length) allSelfAwarenessEvents.push(...finalSample.selfAwarenessEvents);
  latestExecuted = finalSample.scheduler.totalExecuted;
  const feed = summarizeFeed(allLines, startAt, endAt, allSelfAwarenessEvents);
  const scheduler = {
    totalExecutedAtStart: baselineExecuted,
    totalExecutedAtEnd: latestExecuted,
    totalExecutedDelta: latestExecuted - baselineExecuted,
    executionsPerMinute: Number(((latestExecuted - baselineExecuted) / Math.max(1, (endAt - startAt) / 60_000)).toFixed(2)),
    taskCountAtEnd: finalSample.scheduler.taskCount,
    maxInFlightTasks: maxInFlight,
  };

  report.bootTimeMs = bootTimeMs;
  report.schedulerTaskInstrumentation = taskBeaconInstrumentation;
  report.schedulerTaskBeaconDiagnostics = taskBeaconCollector?.snapshot?.() || null;
  report.durationActualMs = endAt - startAt;
  report.sampleCount = samples.length;
  report.feed = feed;
  report.scheduler = scheduler;
  report.runtimePeaks = {
    maxActiveAsyncCount: maxActiveAsync,
    maxVmQueueLength: maxQueueLength,
    maxAsyncWaitQueueLength: maxAsyncWaitQueueLength,
    maxUsedHeapBytes,
  };
  report.governorAtStart = first.governor;
  report.governorAtEnd = finalSample.governor;
  report.processManagerAtEnd = finalSample.processManager;
  report.agentAtEnd = finalSample.agent;
  const interplayStart = first.interplayLog;
  const interplayEnd = finalSample.interplayLog;
  const interplayEventsSeenDelta = interplayStart && interplayEnd
    ? interplayEnd.eventsSeen - interplayStart.eventsSeen
    : null;
  const interplayRawMessagesDelta = interplayStart && interplayEnd
    ? interplayEnd.rawMessagesEmitted - interplayStart.rawMessagesEmitted
    : null;
  const interplayCoalescedEventsDelta = interplayStart && interplayEnd
    ? interplayEnd.coalescedEvents - interplayStart.coalescedEvents
    : null;
  const interplaySummaryMessagesDelta = interplayStart && interplayEnd
    ? interplayEnd.summaryMessagesEmitted - interplayStart.summaryMessagesEmitted
    : null;
  const interplayDisplayRowsDelta = interplayRawMessagesDelta === null
    ? null
    : interplayRawMessagesDelta + interplaySummaryMessagesDelta;
  report.interplayLog = {
    start: interplayStart,
    end: interplayEnd,
    eventsSeenDelta: interplayEventsSeenDelta,
    rawMessagesEmittedDelta: interplayRawMessagesDelta,
    coalescedEventsDelta: interplayCoalescedEventsDelta,
    summaryMessagesEmittedDelta: interplaySummaryMessagesDelta,
    displayRowsEmittedDelta: interplayDisplayRowsDelta,
    accountingConsistent:
      interplayEventsSeenDelta !== null &&
      interplayEventsSeenDelta === interplayRawMessagesDelta + interplayCoalescedEventsDelta,
    displayReductionPercent: interplayEventsSeenDelta > 0
      ? Number(((1 - (interplayDisplayRowsDelta / interplayEventsSeenDelta)) * 100).toFixed(2))
      : null,
  };
  const workspaceLogStart = first.workspaceLog;
  const workspaceLogEnd = finalSample.workspaceLog;
  const workspaceLogEventsSeenDelta = workspaceLogStart && workspaceLogEnd
    ? workspaceLogEnd.eventsSeen - workspaceLogStart.eventsSeen
    : null;
  const workspaceLogRawMessagesDelta = workspaceLogStart && workspaceLogEnd
    ? workspaceLogEnd.rawMessagesEmitted - workspaceLogStart.rawMessagesEmitted
    : null;
  const workspaceLogCoalescedEventsDelta = workspaceLogStart && workspaceLogEnd
    ? workspaceLogEnd.coalescedEvents - workspaceLogStart.coalescedEvents
    : null;
  const workspaceLogSummaryMessagesDelta = workspaceLogStart && workspaceLogEnd
    ? workspaceLogEnd.summaryMessagesEmitted - workspaceLogStart.summaryMessagesEmitted
    : null;
  const workspaceLogDisplayRowsDelta = workspaceLogRawMessagesDelta === null
    ? null
    : workspaceLogRawMessagesDelta + workspaceLogSummaryMessagesDelta;
  report.workspaceLog = {
    start: workspaceLogStart,
    end: workspaceLogEnd,
    eventsSeenDelta: workspaceLogEventsSeenDelta,
    rawMessagesEmittedDelta: workspaceLogRawMessagesDelta,
    coalescedEventsDelta: workspaceLogCoalescedEventsDelta,
    summaryMessagesEmittedDelta: workspaceLogSummaryMessagesDelta,
    displayRowsEmittedDelta: workspaceLogDisplayRowsDelta,
    accountingConsistent:
      workspaceLogEventsSeenDelta !== null &&
      workspaceLogEventsSeenDelta === workspaceLogRawMessagesDelta + workspaceLogCoalescedEventsDelta,
    displayReductionPercent: workspaceLogEventsSeenDelta > 0
      ? Number(((1 - (workspaceLogDisplayRowsDelta / workspaceLogEventsSeenDelta)) * 100).toFixed(2))
      : null,
  };
  const uiFeedDedupeStart = first.uiFeedDedupe;
  const uiFeedDedupeEnd = finalSample.uiFeedDedupe;
  const uiFeedEventsSeenDelta = uiFeedDedupeStart && uiFeedDedupeEnd
    ? uiFeedDedupeEnd.eventsSeen - uiFeedDedupeStart.eventsSeen
    : null;
  const uiFeedRawMessagesDelta = uiFeedDedupeStart && uiFeedDedupeEnd
    ? uiFeedDedupeEnd.rawMessagesEmitted - uiFeedDedupeStart.rawMessagesEmitted
    : null;
  const uiFeedCoalescedEventsDelta = uiFeedDedupeStart && uiFeedDedupeEnd
    ? uiFeedDedupeEnd.coalescedEvents - uiFeedDedupeStart.coalescedEvents
    : null;
  const uiFeedSummaryMessagesDelta = uiFeedDedupeStart && uiFeedDedupeEnd
    ? uiFeedDedupeEnd.summaryMessagesEmitted - uiFeedDedupeStart.summaryMessagesEmitted
    : null;
  const uiFeedEvictedEntriesDelta = uiFeedDedupeStart && uiFeedDedupeEnd
    ? uiFeedDedupeEnd.evictedEntries - uiFeedDedupeStart.evictedEntries
    : null;
  const uiFeedDisplayRowsDelta = uiFeedRawMessagesDelta === null
    ? null
    : uiFeedRawMessagesDelta + uiFeedSummaryMessagesDelta;
  report.uiFeedDedupe = {
    start: uiFeedDedupeStart,
    end: uiFeedDedupeEnd,
    eventsSeenDelta: uiFeedEventsSeenDelta,
    rawMessagesEmittedDelta: uiFeedRawMessagesDelta,
    coalescedEventsDelta: uiFeedCoalescedEventsDelta,
    summaryMessagesEmittedDelta: uiFeedSummaryMessagesDelta,
    evictedEntriesDelta: uiFeedEvictedEntriesDelta,
    displayRowsEmittedDelta: uiFeedDisplayRowsDelta,
    accountingConsistent:
      uiFeedEventsSeenDelta !== null &&
      uiFeedEventsSeenDelta === uiFeedRawMessagesDelta + uiFeedCoalescedEventsDelta,
    capacityNoEvictions: uiFeedEvictedEntriesDelta === 0,
    displayReductionPercent: uiFeedEventsSeenDelta > 0
      ? Number(((1 - (uiFeedDisplayRowsDelta / uiFeedEventsSeenDelta)) * 100).toFixed(2))
      : null,
  };
  const interventionDelta = (finalSample.selfAwareness?.interventionCount ?? 0) - (first.selfAwareness?.interventionCount ?? 0);
  const recoveryDelta = (finalSample.selfAwareness?.recoveryCount ?? 0) - (first.selfAwareness?.recoveryCount ?? 0);
  const pendingAtStart = first.selfAwareness?.recoveryPending ?? null;
  const pendingAtEnd = finalSample.selfAwareness?.recoveryPending ?? null;
  const expectedOpenEpisodesAtEnd =
    (pendingAtStart === true ? 1 : 0) + interventionDelta - recoveryDelta;

  report.selfAwareness = {
    start: first.selfAwareness,
    end: finalSample.selfAwareness,
    interventionDelta,
    recoveryDelta,
    unresolvedWarningDelta: (finalSample.selfAwareness?.unresolvedWarningCount ?? 0) - (first.selfAwareness?.unresolvedWarningCount ?? 0),
    pendingAtStart,
    pendingAtEnd,
    expectedOpenEpisodesAtEnd,
    episodeAccountingConsistent: pendingAtEnd !== null && expectedOpenEpisodesAtEnd === (pendingAtEnd ? 1 : 0),
    unresolvedEpisodesAtEnd: expectedOpenEpisodesAtEnd,
    terminalEventTimeline: feed.selfAwareness.timeline,
  };
  report.gates = {
    bootedFullApplication: true,
    noUncaughtPageErrors: pageErrors.length === 0,
    feedProgress: feed.addedLines >= 10,
    schedulerProgress: scheduler.totalExecutedDelta >= 1,
    noExtendedFeedSilence: feed.maxFeedSilenceMs <= 120_000,
    selfAwarenessOneInterventionPerEpisode:
      !feed.selfAwareness.repeatedInterventionWithoutRecovery &&
      report.selfAwareness.episodeAccountingConsistent,
    selfAwarenessRecoveryAccountingConsistent:
      report.selfAwareness.episodeAccountingConsistent &&
      report.selfAwareness.unresolvedEpisodesAtEnd <= 1,
    selfAwarenessNoOrphanRecovery: !feed.selfAwareness.recoveryWithoutIntervention,
    selfAwarenessInterventionRateBounded:
      interventionDelta <= Math.ceil((endAt - startAt) / 60_000) + 1,
    interplayLogAccountingConsistent: report.interplayLog.accountingConsistent,
    interplayLogCompressionEffective:
      (interplayCoalescedEventsDelta ?? 0) > 0 &&
      (interplayDisplayRowsDelta ?? Infinity) < (interplayEventsSeenDelta ?? 0),
    workspaceLogAccountingConsistent: report.workspaceLog.accountingConsistent,
    workspaceLogCompressionEffective:
      workspaceLogEventsSeenDelta === 0 ||
      (
        (workspaceLogCoalescedEventsDelta ?? 0) > 0 &&
        (workspaceLogDisplayRowsDelta ?? Infinity) < (workspaceLogEventsSeenDelta ?? 0) * 0.25
      ),
    uiFeedDedupeAccountingConsistent: report.uiFeedDedupe.accountingConsistent,
    uiFeedDedupeCapacityNoEvictions: report.uiFeedDedupe.capacityNoEvictions,
    uiFeedDedupeCompressionEffective:
      (uiFeedCoalescedEventsDelta ?? 0) > 0 &&
      (uiFeedDisplayRowsDelta ?? Infinity) < (uiFeedEventsSeenDelta ?? 0),
  };
  report.status = Object.values(report.gates).every(Boolean) ? "PASS" : "FAIL";
} catch (error) {
  // Ask V8 to interrupt the running renderer and publish its current stack.
  // This is the independent fallback when Profiler.stop cannot respond.
  await captureDebuggerPause("soak_error");
  await stopCpuProfiler("soak_error");
  report.failures.push({
    stage: "cognitive feed soak",
    message: error?.stack || error?.message || String(error),
  });
  report.diagnostics = {
    lastSuccessfulSample: samples.length ? samples[samples.length - 1] : null,
    failure: error?.stack || error?.message || String(error),
    schedulerTaskInstrumentation: taskBeaconInstrumentation,
    schedulerTaskBeaconDiagnostics: taskBeaconCollector?.snapshot?.() || null,
    screenshotCaptured: false,
    screenshotPath: null,
  };
  report.status = "FAIL";
} finally {
  await stopCpuProfiler(report.failures.length > 0 ? "teardown_after_failure" : "teardown");
  if (cdpSession) {
    try {
      await closeWithin("CDP profiler session detach", () => cdpSession.detach(), 2_000);
    } catch {}
  }
  if (page && report.failures.length > 0) {
    try {
      await mkdir(path.dirname(FAILURE_SCREENSHOT_PATH), { recursive: true });
      await withTimeout(
        () => page.screenshot({
          path: FAILURE_SCREENSHOT_PATH,
          fullPage: false,
          timeout: 8_000,
          animations: "disabled",
        }),
        9_000,
        "failure diagnostic screenshot"
      );
      report.diagnostics = {
        ...(report.diagnostics || {}),
        screenshotCaptured: true,
        screenshotPath: path.relative(ROOT, FAILURE_SCREENSHOT_PATH),
      };
    } catch (screenshotError) {
      report.diagnostics = {
        ...(report.diagnostics || {}),
        screenshotCaptured: false,
        screenshotError: screenshotError?.stack || screenshotError?.message || String(screenshotError),
      };
    }
  }
  if (page) {
    await closeWithin("Chromium page close", () => page.close(), 3_000);
  }
  if (browser) {
    await closeWithin("Chromium browser close", () => browser.close(), 5_000);
  }
  if (taskBeaconCollector) {
    report.schedulerTaskInstrumentation = taskBeaconInstrumentation;
    report.schedulerTaskBeaconDiagnostics = taskBeaconCollector.snapshot();
    try { await closeWithin("scheduler task beacon server close", () => taskBeaconCollector.close(), 3_000); } catch {}
  }
  await stopApplicationServer();
  // Cleanup failures invalidate an otherwise passing run; never emit a green
  // report if Chromium could not be closed within its deadline.
  if (report.failures.length > 0) report.status = "FAIL";
  report.generatedAt = new Date().toISOString();
  report.pageErrors = pageErrors;
  report.consoleErrors = consoleErrors;
  report.serverOutput = serverOutput;
  await mkdir(path.dirname(REPORT_PATH), { recursive: true });
  await writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}
if (report.status !== "PASS") process.exitCode = 1;
