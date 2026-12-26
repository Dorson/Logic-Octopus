#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const TARGET_URL = (process.env.PAGES_URL || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const DURATION_MS = Math.max(10_000, Math.min(300_000, Number(process.env.VFS_STORAGE_AUDIT_MS || 60_000)));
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

async function captureReadOnlyDiagnostic() {
  return page.evaluate(() => {
    const agent = window.Octopus;
    const tool = agent?.ToolForge?.registry?.get?.("vfs_storage_diagnostics");
    if (!tool || typeof tool.fn !== "function") {
      throw new Error("The native vfs_storage_diagnostics tool is not registered.");
    }
    const read = () => {
      const encoded = tool.fn();
      return typeof encoded === "string" ? JSON.parse(encoded) : encoded;
    };
    const first = read();
    const second = read();
    const fingerprint = value => JSON.stringify({
      fileCount: value.fileCount,
      capacity: value.capacity,
      classes: value.classes,
      largestFiles: value.largestFiles,
      episodicBacklog: value.episodicBacklog,
      contentCache: value.contentCache,
      storageGrowthProjection: value.storageGrowthProjection,
      mutationRing: {
        sampledEventCount: value.recentMutations?.sampledEventCount,
        ringEntryCount: value.recentMutations?.ringEntryCount,
        ringCapacity: value.recentMutations?.ringCapacity,
        byClass: (value.recentMutations?.byClass || []).map(group => ({
          storageClass: group.storageClass,
          eventCount: group.eventCount,
          succeeded: group.succeeded,
          positiveDeltaSize: group.positiveDeltaSize,
          negativeDeltaSize: group.negativeDeltaSize,
          netDeltaSize: group.netDeltaSize,
          operations: group.operations,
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
  });
}

let output = {
  status: "FAIL",
  sourceSha: SOURCE_SHA,
  url: TARGET_URL,
  requestedObservationMs: DURATION_MS,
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

  const startedAt = Date.now();
  const initial = await captureReadOnlyDiagnostic();
  await page.waitForTimeout(DURATION_MS);
  const finishedAt = Date.now();
  const final = await captureReadOnlyDiagnostic();
  const growthProjection = final.report.storageGrowthProjection;
  assert.ok(growthProjection, "native diagnostic tool must include its read-only storage growth scenarios");
  const artifactClass = final.report.classes.find(group => group.storageClass === "durable_epistemic_artifact") || {
    storageClass: "durable_epistemic_artifact",
    fileCount: 0,
    accountedSize: 0,
    observed: false,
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
  mutationEvents: output.vfsDiagnostics.recentMutations.sampledEventCount,
  growthStatus: output.growthProjection.aggregate.status,
  aggregateGrowthRates: output.growthProjection.aggregate.rates,
  aggregateOneMonth: output.growthProjection.aggregate.projections?.oneMonth || null,
  aggregateOneYear: output.growthProjection.aggregate.projections?.oneYear || null,
  aggregateTenYears: output.growthProjection.aggregate.projections?.tenYears || null,
  capacity: output.vfsDiagnostics.capacity,
  storageClasses: output.vfsDiagnostics.classes,
  mutationRing: output.vfsDiagnostics.recentMutations,
  classGrowth: output.growthProjection.classes,
  pageErrors: pageErrors.length,
  consoleErrors: consoleErrors.length,
}, null, 2));
