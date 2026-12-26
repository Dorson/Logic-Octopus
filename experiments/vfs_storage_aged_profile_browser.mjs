import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const TARGET_URL = process.env.PAGES_URL || "http://127.0.0.1:4173/";
const SOURCE_SHA = process.env.VFS_STORAGE_SOURCE_SHA || process.env.GITHUB_SHA || null;
const DURATION_MS = 300_000;
const WINDOW_MS = 60_000;
const OUTPUT_PATH = "artifacts/vfs-storage-aged-profile/runtime-report.json";
const PROFILE_DIR = process.env.VFS_PROFILE_DIR || "/tmp/logic-octopus-vfs-aged-profile";
const context = await chromium.launchPersistentContext(PROFILE_DIR, {
  headless: true,
  viewport: { width: 1440, height: 1000 },
  serviceWorkers: "allow",
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});
const page = context.pages()[0] || await context.newPage();
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(String(error.message || error)));
page.on("console", message => {
  if (message.type() !== "error") return;
  const value = message.text();
  if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) consoleErrors.push(value.slice(0, 1000));
});

async function waitForApp() {
  const response = await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  assert.ok(response && response.ok(), "local Vite app must return a successful HTTP response");
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted &&
    window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn), null, { timeout: 120_000 });
}

async function capture(recentWindowMs = WINDOW_MS) {
  return page.evaluate(requestedWindowMs => {
    const tool = window.Octopus?.ToolForge?.registry?.get?.("vfs_storage_diagnostics");
    if (!tool || typeof tool.fn !== "function") throw new Error("vfs_storage_diagnostics is not registered");
    const read = () => {
      const encoded = tool.fn(String(requestedWindowMs));
      return typeof encoded === "string" ? JSON.parse(encoded) : encoded;
    };
    const first = read();
    const second = read();
    const stableProjection = value => JSON.stringify({
      fileCount: value.fileCount,
      capacity: value.capacity,
      classes: value.classes,
      largestFiles: value.largestFiles,
      artifactDirectory: value.artifactDirectory,
      episodicBacklog: value.episodicBacklog,
      contentCache: value.contentCache,
      recentMutations: value.recentMutations,
    });
    return {
      appBooted: Boolean(window.Octopus?._booted),
      report: second,
      repeatedCallsReadOnly: stableProjection(first) === stableProjection(second),
    };
  }, recentWindowMs);
}

let output = {
  status: "FAIL",
  sourceSha: SOURCE_SHA,
  url: TARGET_URL,
  profileType: "isolated persistent Chromium profile with synthetic IndexedDB fixture",
  requestedObservationMs: DURATION_MS,
  sampleWindowMs: WINDOW_MS,
  pageErrors,
  consoleErrors,
};

try {
  await waitForApp();

  const fixture = await page.evaluate(async () => {
    const module = await import("/src/vfs.js");
    const VFS = module.VFS;
    if (!VFS || !(VFS.files instanceof Map) || typeof VFS.write !== "function") {
      throw new Error("Vite module did not expose the running app VFS instance");
    }

    const now = Date.now();
    const committedPaths = [];
    const add = async (path, content, ageDays, metadata = {}) => {
      const ok = await VFS.write(path, content, {
        origin: metadata.origin || "self",
        generatedBySelf: metadata.generatedBySelf !== false,
        isScratchpad: metadata.isScratchpad === true,
      });
      if (!ok) throw new Error("VFS rejected synthetic fixture write: " + path);
      const file = VFS.files.get(path);
      file.created = now - ageDays * 86_400_000;
      file.modified = file.created + 60_000;
      committedPaths.push(path);
    };

    const legacyThoughtPaths = [];
    for (let index = 1; index <= 120; index += 1) {
      const filePath = "/artifacts/thought_" + String(700000 + index) + ".txt";
      const body = "SYNTHETIC TEST FIXTURE — legacy thought artifact " + index +
        "\nEvidence: controlled fixture text only; not a real user memory.\n" +
        ("A small persisted thought record used to test inventory classification and file-count scaling.\n").repeat(2 + (index % 4));
      await add(filePath, body, 120 + index);
      legacyThoughtPaths.push(filePath);
    }

    const briefPaths = [];
    for (let index = 1; index <= 12; index += 1) {
      const id = "fixture_brief_" + String(index).padStart(3, "0");
      if (index % 2 === 0) {
        const filePath = "/artifacts/epistemic_brief_" + id + ".json";
        await add(filePath, JSON.stringify({
          syntheticFixture: true,
          id,
          claims: Array.from({ length: 8 }, (_, item) => ({
            claim: "synthetic claim " + item,
            evidence: ["fixture-source-" + item],
            confidence: 0.5,
          })),
        }), 30 + index);
        briefPaths.push(filePath);
      } else {
        const filePath = "/artifacts/epistemic_brief_" + id + ".md";
        await add(filePath, "# Synthetic epistemic brief " + id +
          "\n\nThis content is synthetic test data; it is not a real user record.\n", 30 + index);
        briefPaths.push(filePath);
      }
    }

    await add("/artifacts/index.json", JSON.stringify({
      syntheticFixture: true,
      thoughtFiles: legacyThoughtPaths,
      briefFiles: briefPaths,
    }), 30);

    await add("/memory/thought_log.txt",
      ("SYNTHETIC THOUGHT LOG ENTRY — test workload only. " +
       "A short internal audit entry with no real user content.\n").repeat(900), 3);
    await add("/memory/long_term_knowledge.json", JSON.stringify({
      syntheticFixture: true,
      entries: Array.from({ length: 420 }, (_, index) => ({
        id: "knowledge-" + index,
        topic: "synthetic topic " + (index % 35),
        evidence: ["fixture-" + index, "fixture-" + (index + 1)],
        confidence: 0.4 + (index % 5) / 10,
      })),
    }), 18);
    await add("/memory/long_term.txt",
      ("SYNTHETIC LONG-TERM JOURNAL ENTRY — test fixture only. " +
       "This represents accumulated notes without real user information.\n").repeat(360), 45);
    await add("/memory/semantic_lexical_index.json", JSON.stringify({
      syntheticFixture: true,
      terms: Array.from({ length: 4_000 }, (_, index) => ({
        token: "fixture-token-" + index,
        documents: ["knowledge-" + index, "knowledge-" + (index + 1)],
        weight: (index % 100) / 100,
      })),
    }), 10);

    const dailyPaths = [];
    for (let daysAgo = 1; daysAgo <= 14; daysAgo += 1) {
      const date = new Date(now - daysAgo * 86_400_000).toISOString().slice(0, 10);
      const filePath = "/memory/logs_" + date + ".txt";
      await add(filePath, "SYNTHETIC DAILY LOG " + date +
        "\nFixture-only event history.\n".repeat(18), daysAgo);
      dailyPaths.push(filePath);
    }
    const weeklyPaths = [];
    for (const week of ["2026-W48", "2026-W49", "2026-W50", "2026-W51"]) {
      const filePath = "/memory/week_" + week + ".txt";
      await add(filePath, ("SYNTHETIC WEEKLY SUMMARY " + week +
        "\nFixture-only consolidation example.\n").repeat(60), 10);
      weeklyPaths.push(filePath);
    }

    await add("/goals/completed.txt",
      ("SYNTHETIC COMPLETED-GOAL AUDIT ENTRY.\n").repeat(220), 12);
    await add("/audits/runtime-observation.log",
      ("SYNTHETIC OPERATIONAL AUDIT ENTRY.\n").repeat(250), 2);
    await add("/cache/temporary-fixture.txt",
      ("SYNTHETIC EPHEMERAL CACHE ENTRY.\n").repeat(100), 0);
    await add("/documents/user-owned-fixture-notes.txt",
      "SYNTHETIC USER-OWNED FIXTURE DOCUMENT. Not real user data.\n",
      20,
      { origin: "external", generatedBySelf: false, isScratchpad: false });

    const commit = await VFS.commitPathsToIndexedDB(committedPaths);
    if (commit?.status !== "COMMITTED" || commit?.storage !== "INDEXEDDB" ||
        commit?.count !== committedPaths.length) {
      throw new Error("Strict IndexedDB fixture commit did not confirm every path");
    }

    return {
      committedPathCount: committedPaths.length,
      legacyThoughtFileCount: legacyThoughtPaths.length,
      epistemicBriefFileCount: briefPaths.length,
      dailyLogFileCount: dailyPaths.length,
      weeklyArchiveFileCount: weeklyPaths.length,
      committedPathCountMatches: commit.count === committedPaths.length,
      committedSizeUnits: committedPaths.reduce((sum, filePath) => sum + VFS.files.get(filePath).size, 0),
      sourceAgesDays: { oldestLegacyThought: 120 + 120, newestLegacyThought: 121 },
    };
  });

  // Reload in the same persistent Chromium profile. IndexedDB-backed VFS metadata
  // must be restored by normal app startup before the diagnostic is queried.
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted &&
    window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn), null, { timeout: 120_000 });

  const persistence = await page.evaluate(async expected => {
    const { VFS } = await import("/src/vfs.js");
    const report = VFS.getStorageDiagnostics({ topFiles: 25, recentWindowMs: 60_000 });
    return {
      fileCount: VFS.files.size,
      totalSize: report.capacity.accountedSize,
      artifactFileCount: report.artifactDirectory.fileCount,
      artifactSize: report.artifactDirectory.accountedSize,
      legacyThoughtFileCount: [...VFS.files.keys()].filter(filePath => /^\/artifacts\/thought_\d+\.txt$/i.test(filePath)).length,
      indexedDbMetadataRestored: VFS.files.has("/artifacts/thought_700001.txt") &&
        VFS.files.has("/memory/semantic_lexical_index.json"),
      expectedFixturePathCount: expected.committedPathCount,
    };
  }, fixture);

  assert.equal(persistence.indexedDbMetadataRestored, true,
    "synthetic fixture metadata must survive a full page reload through IndexedDB");
  assert.equal(persistence.legacyThoughtFileCount, fixture.legacyThoughtFileCount,
    "all seeded legacy thought artifacts must be present after reload");

  const initial = await capture(WINDOW_MS);
  assert.equal(initial.appBooted, true);
  assert.equal(initial.repeatedCallsReadOnly, true);
  assert.ok(initial.report.fileCount >= fixture.committedPathCount,
    "reloaded VFS must retain all synthetic fixture paths");
  assert.equal(initial.report.capacity.metadataSizeMatchesTrackedSize, true);

  const startedAt = Date.now();
  const windowSamples = [];
  let final = initial;
  for (let index = 1; index <= 5; index += 1) {
    await page.waitForTimeout(Math.max(0, startedAt + index * WINDOW_MS - Date.now()));
    const capturedAt = Date.now();
    const snapshot = await capture(WINDOW_MS);
    const report = snapshot.report;
    assert.equal(snapshot.repeatedCallsReadOnly, true, "paired diagnostic calls must be read-only");
    assert.equal(report.capacity.metadataSizeMatchesTrackedSize, true,
      "VFS tracked-size accounting must reconcile with metadata");
    assert.equal(report.artifactDirectory.pathPrefix, "/artifacts/");
    assert.equal(report.artifactDirectory.fileCount,
      report.artifactDirectory.byKind.reduce((sum, group) => sum + group.fileCount, 0));
    assert.equal(report.artifactDirectory.accountedSize,
      report.artifactDirectory.byKind.reduce((sum, group) => sum + group.accountedSize, 0));
    assert.equal(report.recentMutations.windowMs, WINDOW_MS);
    assert.equal(report.recentMutations.observedWindowMs,
      report.recentMutations.sampledEventCount > 0 ? WINDOW_MS : 0,
      "complete nonempty one-minute rate samples must use the requested window");
    assert.equal(report.storageGrowthProjection?.observation?.ringMayBeTruncated, false,
      "the requested one-minute sample must fit in the bounded mutation ring");
    assert.ok(report.recentMutations.byPath.length <= 25);
    assert.equal(report.recentMutations.omittedPathCount,
      report.recentMutations.pathCount - report.recentMutations.byPath.length);

    windowSamples.push({
      sampleIndex: index,
      capturedAt: new Date(capturedAt).toISOString(),
      observedWindowMs: report.recentMutations.observedWindowMs,
      sampledEventCount: report.recentMutations.sampledEventCount,
      ringEntryCount: report.recentMutations.ringEntryCount,
      ringCapacity: report.recentMutations.ringCapacity,
      ringSaturated: report.recentMutations.ringSaturated,
      ringMayBeTruncated: report.recentMutations.ringMayBeTruncated,
      repeatedCallsReadOnly: snapshot.repeatedCallsReadOnly,
      aggregateRates: report.storageGrowthProjection?.aggregate?.rates ?? null,
      classRates: (report.storageGrowthProjection?.classes ?? [])
        .filter(group => group.rates)
        .map(group => ({
          storageClass: group.storageClass,
          rates: group.rates,
          mutationEventCount: group.mutationEventCount,
        })),
      topPathWriters: report.recentMutations.byPath.slice(0, 10),
    });
    final = snapshot;
  }

  const finishedAt = Date.now();
  output = {
    ...output,
    status: "PASS",
    fixture,
    persistenceAfterReload: persistence,
    observationStartedAt: new Date(startedAt).toISOString(),
    observationFinishedAt: new Date(finishedAt).toISOString(),
    actualObservationMs: finishedAt - startedAt,
    initialRuntime: {
      fileCount: initial.report.fileCount,
      accountedSize: initial.report.capacity.accountedSize,
      artifactDirectory: initial.report.artifactDirectory,
      classes: initial.report.classes,
    },
    finalRuntime: {
      fileCount: final.report.fileCount,
      accountedSize: final.report.capacity.accountedSize,
      artifactDirectory: final.report.artifactDirectory,
      classes: final.report.classes,
      largestFiles: final.report.largestFiles,
      episodicBacklog: final.report.episodicBacklog,
      contentCache: final.report.contentCache,
      recentMutations: final.report.recentMutations,
      storageGrowthProjection: final.report.storageGrowthProjection,
      historicalRecallCache: final.report.historicalRecallCache,
    },
    windowSamples,
    diagnosticsReadOnly: windowSamples.every(sample => sample.repeatedCallsReadOnly),
    pageErrors,
    consoleErrors,
    interpretation: "Fixture inventory and post-reload persistence are direct test evidence. The 5-minute runtime rates reflect this isolated synthetic profile plus normal CI app activity; they are not measurements of a user's browser profile or a production workload.",
  };
} catch (error) {
  output.error = String(error?.stack || error?.message || error);
  output.pageErrors = pageErrors;
  output.consoleErrors = consoleErrors;
} finally {
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2));
  await context.close();
}

assert.equal(output.status, "PASS", output.error || "aged VFS profile diagnostics failed");
assert.equal(output.persistenceAfterReload.indexedDbMetadataRestored, true);
assert.equal(output.persistenceAfterReload.legacyThoughtFileCount, output.fixture.legacyThoughtFileCount);
assert.equal(output.diagnosticsReadOnly, true, "all paired read-only diagnostic samples must remain stable");
assert.equal(output.windowSamples.every(sample => !sample.ringMayBeTruncated), true,
  "every selected sample must fit within the telemetry ring");
assert.equal(pageErrors.length, 0, "no uncaught page errors during the audit");
assert.equal(consoleErrors.length, 0, "no browser console errors during the audit");

console.log("[VFS aged-profile diagnostics] report saved: " + OUTPUT_PATH);
console.log(JSON.stringify({
  sourceSha: SOURCE_SHA,
  fixture: output.fixture,
  persistenceAfterReload: output.persistenceAfterReload,
  actualObservationMs: output.actualObservationMs,
  initialFileCount: output.initialRuntime.fileCount,
  finalFileCount: output.finalRuntime.fileCount,
  finalArtifactDirectory: output.finalRuntime.artifactDirectory,
  finalClasses: output.finalRuntime.classes,
  finalTopFiles: output.finalRuntime.largestFiles,
  windows: windowSamplesSummary(output.windowSamples),
  pageErrors: pageErrors.length,
  consoleErrors: consoleErrors.length,
}, null, 2));

function windowSamplesSummary(samples) {
  return samples.map(sample => ({
    sampleIndex: sample.sampleIndex,
    observedWindowMs: sample.observedWindowMs,
    sampledEventCount: sample.sampledEventCount,
    ringMayBeTruncated: sample.ringMayBeTruncated,
    aggregateRates: sample.aggregateRates,
    classRates: sample.classRates,
  }));
}
