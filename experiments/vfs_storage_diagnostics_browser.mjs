#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const TARGET_URL = (process.env.PAGES_URL || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const DURATION_MS = Math.max(60_000, Math.min(300_000, Number(process.env.VFS_STORAGE_AUDIT_MS || 60_000)));
const SAMPLE_WINDOW_MS = 60_000;
const OUTPUT_PATH = process.env.VFS_STORAGE_AUDIT_OUT || "artifacts/vfs-storage-diagnostics/runtime-report.json";
const SOURCE_SHA = process.env.VFS_STORAGE_SOURCE_SHA || process.env.GITHUB_SHA || null;

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  serviceWorkers: "allow",
});
const page = await context.newPage();
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(String(error.message || error)));
page.on("console", message => {
  if (message.type() !== "error") return;
  const value = message.text();
  if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) consoleErrors.push(value.slice(0, 1000));
});

async function captureReadOnlyDiagnostic(recentWindowMs = SAMPLE_WINDOW_MS) {
  return page.evaluate(requestedWindowMs => {
    const agent = window.Octopus;
    const tool = agent?.ToolForge?.registry?.get?.("vfs_storage_diagnostics");
    if (!tool || typeof tool.fn !== "function") {
      throw new Error("The native vfs_storage_diagnostics tool is not registered.");
    }
    const read = () => {
      const encoded = tool.fn(String(requestedWindowMs));
      return typeof encoded === "string" ? JSON.parse(encoded) : encoded;
    };
    const first = read();
    const second = read();
    const fingerprint = value => JSON.stringify({
      fileCount: value.fileCount,
      capacity: value.capacity,
      classes: value.classes,
      largestFiles: value.largestFiles,
      artifactDirectory: value.artifactDirectory,
      episodicBacklog: value.episodicBacklog,
      contentCache: value.contentCache,
      mutationRing: {
        sampledEventCount: value.recentMutations?.sampledEventCount,
        ringEntryCount: value.recentMutations?.ringEntryCount,
        ringCapacity: value.recentMutations?.ringCapacity,
        ringSaturated: value.recentMutations?.ringSaturated,
        ringMayBeTruncated: value.recentMutations?.ringMayBeTruncated,
        pathCount: value.recentMutations?.pathCount,
        omittedPathCount: value.recentMutations?.omittedPathCount,
        byClass: (value.recentMutations?.byClass || []).map(group => ({
          storageClass: group.storageClass,
          eventCount: group.eventCount,
          succeeded: group.succeeded,
          positiveDeltaSize: group.positiveDeltaSize,
          negativeDeltaSize: group.negativeDeltaSize,
          netDeltaSize: group.netDeltaSize,
          operations: group.operations,
        })),
        byPath: (value.recentMutations?.byPath || []).map(group => ({
          path: group.path,
          storageClass: group.storageClass,
          eventCount: group.eventCount,
          succeeded: group.succeeded,
          rejectedOrStale: group.rejectedOrStale,
          positiveDeltaSize: group.positiveDeltaSize,
          negativeDeltaSize: group.negativeDeltaSize,
          netDeltaSize: group.netDeltaSize,
          operations: group.operations,
          lastMutationAt: group.lastMutationAt,
        })),
      },
    });
    return {
      appState: agent?.state ?? null,
      appBooted: Boolean(agent?._booted),
      toolRegistered: true,
      report: second,
      repeatedCallsReadOnly: fingerprint(first) === fingerprint(second),
      consecutiveCallFileCountStable: first.fileCount === second.fileCount,
      consecutiveCallSizeStable:
        first.capacity?.accountedSize === second.capacity?.accountedSize &&
        first.capacity?.metadataSizeTotal === second.capacity?.metadataSizeTotal,
      consecutiveCallMutationRingStable:
        first.recentMutations?.ringEntryCount === second.recentMutations?.ringEntryCount &&
        first.recentMutations?.sampledEventCount === second.recentMutations?.sampledEventCount,
    };
  }, recentWindowMs);
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

let output = {
  status: "FAIL",
  sourceSha: SOURCE_SHA,
  url: TARGET_URL,
  requestedObservationMs: DURATION_MS,
  sampleWindowMs: SAMPLE_WINDOW_MS,
  pageErrors,
  consoleErrors,
};

try {
  const response = await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  assert.ok(response && response.ok(), "production preview must return a successful HTTP response");
  await page.waitForFunction(() =>
    Boolean(
      window.Octopus &&
      window.Octopus._booted &&
      window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn
    ),
    null,
    { timeout: 120_000 },
  );

  const initial = await captureReadOnlyDiagnostic(SAMPLE_WINDOW_MS);
  const startedAt = Date.now();
  const sampleCount = Math.ceil(DURATION_MS / SAMPLE_WINDOW_MS);
  const windowSamples = [];
  let final = initial;

  for (let index = 1; index <= sampleCount; index += 1) {
    const targetAt = startedAt + index * SAMPLE_WINDOW_MS;
    const waitMs = targetAt - Date.now();
    if (waitMs > 0) await page.waitForTimeout(waitMs);

    const capturedAt = Date.now();
    const snapshot = await captureReadOnlyDiagnostic(SAMPLE_WINDOW_MS);
    const report = snapshot.report;
    const projection = report.storageGrowthProjection;
    assert.ok(projection, "native diagnostic tool must include its read-only storage growth scenarios");
    const artifactInventory = report.artifactDirectory;
    assert.ok(artifactInventory && artifactInventory.pathPrefix === "/artifacts/",
      "native diagnostic must expose the exact artifact directory inventory");
    assert.equal(artifactInventory.classificationBasis,
      "path and filename patterns only; file contents are not inspected",
      "artifact categories must not imply content verification");
    assert.equal(artifactInventory.fileCount,
      artifactInventory.byKind.reduce((sum, group) => sum + group.fileCount, 0),
      "artifact pattern buckets must account for every artifact-directory path exactly once");
    assert.equal(artifactInventory.accountedSize,
      artifactInventory.byKind.reduce((sum, group) => sum + group.accountedSize, 0),
      "artifact pattern buckets must reconcile with the directory's accounted size");
    assert.ok(artifactInventory.largestFiles.length <= 25,
      "artifact path details must remain bounded");
    assert.ok(artifactInventory.largestFiles.every(file => file.path.startsWith("/artifacts/")),
      "artifact inventory must not include prefix-lookalike directories");
    const mutationPaths = report.recentMutations;
    assert.ok(Array.isArray(mutationPaths.byPath),
      "native diagnostic must expose recent per-path mutation attribution");
    assert.ok(mutationPaths.pathCount >= mutationPaths.byPath.length);
    assert.ok(mutationPaths.byPath.length <= 25,
      "per-path mutation detail must remain bounded");
    assert.equal(mutationPaths.omittedPathCount, mutationPaths.pathCount - mutationPaths.byPath.length,
      "omitted path count must reconcile exactly with the bounded view");
    assert.equal(report.recentMutations.windowMs, SAMPLE_WINDOW_MS,
      "the native tool must honor the requested rolling observation window");
    assert.equal(
      report.recentMutations.observedWindowMs,
      report.recentMutations.sampledEventCount > 0 ? SAMPLE_WINDOW_MS : 0,
      "a complete nonempty rolling sample must use the full requested window as its rate denominator",
    );
    assert.equal(report.capacity.metadataSizeMatchesTrackedSize, true,
      "VFS tracked-size accounting must reconcile with per-file metadata");
    assert.equal(snapshot.repeatedCallsReadOnly, true,
      "repeated diagnostic calls must not mutate VFS state");
    assert.equal(projection.observation.ringMayBeTruncated, false,
      "the selected one-minute window must fit inside the bounded mutation ring");

    windowSamples.push({
      sampleIndex: index,
      capturedAt: new Date(capturedAt).toISOString(),
      observedWindowMs: report.recentMutations.observedWindowMs,
      sampledEventCount: report.recentMutations.sampledEventCount,
      ringEntryCount: report.recentMutations.ringEntryCount,
      ringCapacity: report.recentMutations.ringCapacity,
      ringSaturated: projection.observation.ringSaturated,
      ringMayBeTruncated: projection.observation.ringMayBeTruncated,
      aggregateRates: projection.aggregate.rates,
      classRates: projection.classes.filter(group => group.rates).map(group => ({
        storageClass: group.storageClass,
        rates: group.rates,
        eventCount: group.mutationEventCount,
        successfulMutationCount: group.successfulMutationCount,
      })),
      metadataSizeMatchesTrackedSize: report.capacity.metadataSizeMatchesTrackedSize,
      repeatedCallsReadOnly: snapshot.repeatedCallsReadOnly,
    });
    final = snapshot;
  }

  const finishedAt = Date.now();
  const growthProjection = final.report.storageGrowthProjection;
  const artifactClass = final.report.classes.find(group => group.storageClass === "durable_epistemic_artifact") || {
    storageClass: "durable_epistemic_artifact",
    fileCount: 0,
    accountedSize: 0,
    observed: false,
  };
  const aggregateNetRates = windowSamples
    .map(sample => sample.aggregateRates?.netBytesPerMinute)
    .filter(Number.isFinite);
  const aggregatePositiveRates = windowSamples
    .map(sample => sample.aggregateRates?.grossPositiveBytesPerMinute)
    .filter(Number.isFinite);
  const classNames = [...new Set(windowSamples.flatMap(sample => sample.classRates.map(group => group.storageClass)))].sort();
  const classMedianNetRates = Object.fromEntries(classNames.map(storageClass => {
    const rates = windowSamples.flatMap(sample => sample.classRates
      .filter(group => group.storageClass === storageClass)
      .map(group => group.rates.netBytesPerMinute));
    return [storageClass, { medianNetBytesPerMinute: median(rates), windowCount: rates.length }];
  }));
  const windowSampleSummary = {
    cadenceMs: SAMPLE_WINDOW_MS,
    sampleCount: windowSamples.length,
    completeWindowCount: windowSamples.filter(sample => !sample.ringMayBeTruncated).length,
    truncatedWindowCount: windowSamples.filter(sample => sample.ringMayBeTruncated).length,
    allWindowsComplete: windowSamples.length === sampleCount && windowSamples.every(sample => !sample.ringMayBeTruncated),
    aggregateNetBytesPerMinute: {
      median: median(aggregateNetRates),
      minimum: aggregateNetRates.length ? Math.min(...aggregateNetRates) : null,
      maximum: aggregateNetRates.length ? Math.max(...aggregateNetRates) : null,
      sampleCount: aggregateNetRates.length,
    },
    aggregateGrossPositiveBytesPerMinute: {
      median: median(aggregatePositiveRates),
      minimum: aggregatePositiveRates.length ? Math.min(...aggregatePositiveRates) : null,
      maximum: aggregatePositiveRates.length ? Math.max(...aggregatePositiveRates) : null,
      sampleCount: aggregatePositiveRates.length,
    },
    classMedianNetBytesPerMinute: classMedianNetRates,
    interpretation: "successive rolling one-minute windows sampled at one-minute cadence; medians/ranges summarize this test workload and are not statistical confidence intervals or long-term forecasts",
  };

  output = {
    ...output,
    status: "PASS",
    observationStartedAt: new Date(startedAt).toISOString(),
    observationFinishedAt: new Date(finishedAt).toISOString(),
    actualObservationMs: finishedAt - startedAt,
    initialRuntime: {
      appBooted: initial.appBooted,
      appState: initial.appState,
      fileCount: initial.report.fileCount,
      accountedSize: initial.report.capacity.accountedSize,
      durableArtifactFileCount: initial.report.classes.find(group => group.storageClass === "durable_epistemic_artifact")?.fileCount || 0,
      recentMutationEventCount: initial.report.recentMutations.sampledEventCount,
    },
    finalRuntime: {
      appBooted: final.appBooted,
      appState: final.appState,
      fileCount: final.report.fileCount,
      durableArtifactClass: artifactClass,
    },
    windowSamples,
    windowSampleSummary,
    readOnlyDiagnosticChecks: {
      initialRepeatedCallsReadOnly: initial.repeatedCallsReadOnly,
      finalRepeatedCallsReadOnly: final.repeatedCallsReadOnly,
      fileCountStableWithinEachPair: initial.consecutiveCallFileCountStable && final.consecutiveCallFileCountStable,
      accountedSizeStableWithinEachPair: initial.consecutiveCallSizeStable && final.consecutiveCallSizeStable,
      mutationRingStableWithinEachPair: initial.consecutiveCallMutationRingStable && final.consecutiveCallMutationRingStable,
      noDiagnosticWritesInferred: initial.repeatedCallsReadOnly && final.repeatedCallsReadOnly,
    },
    vfsDiagnostics: final.report,
    growthProjection,
    pageErrors,
    consoleErrors,
  };
} catch (error) {
  output.error = String(error?.stack || error?.message || error);
  output.pageErrors = pageErrors;
  output.consoleErrors = consoleErrors;
} finally {
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2));
  await context.close();
  await browser.close();
}

assert.equal(output.status, "PASS", output.error || "storage diagnostic browser audit failed");
assert.equal(output.readOnlyDiagnosticChecks.initialRepeatedCallsReadOnly, true);
assert.equal(output.readOnlyDiagnosticChecks.finalRepeatedCallsReadOnly, true);
assert.equal(output.readOnlyDiagnosticChecks.noDiagnosticWritesInferred, true);
assert.equal(output.windowSampleSummary.allWindowsComplete, true,
  "all requested rolling sample windows must be complete within the bounded telemetry ring");
assert.equal(output.vfsDiagnostics.capacity.metadataSizeMatchesTrackedSize, true,
  "VFS tracked-size accounting must reconcile with per-file metadata");
assert.equal(pageErrors.length, 0, "no uncaught page errors during storage observation");
assert.equal(consoleErrors.length, 0, "no browser console errors during storage observation");

console.log("[VFS storage diagnostics] report saved:", OUTPUT_PATH);
console.log(JSON.stringify({
  sourceSha: SOURCE_SHA,
  actualObservationMs: output.actualObservationMs,
  fileCount: output.vfsDiagnostics.fileCount,
  totalVfsBytes: output.vfsDiagnostics.capacity.accountedSize,
  durableArtifactClass: output.finalRuntime.durableArtifactClass,
  windowSampleSummary: output.windowSampleSummary,
  windowSamples: output.windowSamples,
  pageErrors: pageErrors.length,
  consoleErrors: consoleErrors.length,
}, null, 2));
