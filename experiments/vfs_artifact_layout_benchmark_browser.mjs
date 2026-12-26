import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const TARGET_URL = process.env.PAGES_URL || "http://127.0.0.1:4173/";
const SOURCE_SHA = process.env.VFS_STORAGE_SOURCE_SHA || process.env.GITHUB_SHA || null;
const PROFILE_DIR = process.env.VFS_BENCH_PROFILE_DIR || "/tmp/logic-octopus-vfs-layout-benchmark";
const OUTPUT_PATH = "artifacts/vfs-artifact-layout-benchmark/report.json";
const COHORT_SIZES = [100, 500, 1000];
const WARM_QUERY_COUNT = 500;
const UPDATE_SAMPLE_COUNT = 12;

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
  assert.ok(response && response.ok(), "local application must return a successful HTTP response");
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted &&
    window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn), null, { timeout: 120_000 });
  await page.evaluate(async () => {
    window.isPaused = true;
    const bridge = window.Octopus?.workerBridge;
    bridge?.pause?.();
    if (typeof bridge?.waitForIdle === "function") await bridge.waitForIdle(30_000, 10);
  });
}

function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index];
}
function summary(values) {
  const clean = values.filter(Number.isFinite);
  return {
    count: clean.length,
    p50Ms: percentile(clean, 0.50),
    p95Ms: percentile(clean, 0.95),
    meanMs: clean.length ? clean.reduce((sum, value) => sum + value, 0) / clean.length : null,
    maxMs: clean.length ? Math.max(...clean) : null,
  };
}
function makeRecord(index) {
  const id = "fact-" + String(index).padStart(6, "0");
  const sentence = "Synthetic memory entry " + index +
    " records a controlled test fact with source provenance and a modest contextual description. ";
  return {
    id,
    value: {
      schemaVersion: 1,
      topic: "topic-" + (index % 37),
      title: "Synthetic evidence item " + index,
      body: (sentence.repeat(4)).slice(0, 360),
      sourceRefs: ["fixture-source-" + (index % 53), "fixture-batch-20261226"],
      confidence: 0.45 + (index % 50) / 100,
      tags: ["synthetic", "benchmark", "memory-" + (index % 19)],
      version: 0,
    },
  };
}

let output = {
  status: "FAIL",
  sourceSha: SOURCE_SHA,
  url: TARGET_URL,
  profileType: "isolated persistent Chromium profile; synthetic records only",
  cohortSizes: COHORT_SIZES,
  warmQueryCount: WARM_QUERY_COUNT,
  updateSampleCount: UPDATE_SAMPLE_COUNT,
  pageErrors,
  consoleErrors,
};

try {
  await waitForApp();
  const seed = await page.evaluate(async ({ cohortSizes }) => {
    const { VFS } = await import("/src/vfs.js");
    const { VFS_IDB } = await import("/src/vfs_idb.js");
    if (!VFS_IDB.db) await VFS_IDB.init();
    if (!VFS_IDB.db) throw new Error("IndexedDB is unavailable; benchmark requires durable browser persistence");

    const originalScheduleSave = VFS.scheduleSave;
    const priorSize = VFS._totalSize;
    const priorFileCount = VFS.files.size;
    VFS.scheduleSave = () => {};

    const results = [];
    const allPaths = [];
    const started = performance.now();

    try {
      for (const count of cohortSizes) {
        const records = Array.from({ length: count }, (_, index) => {
          const id = "fact-" + String(index).padStart(6, "0");
          const sentence = "Synthetic memory entry " + index +
            " records a controlled test fact with source provenance and a modest contextual description. ";
          return {
            id,
            value: {
              schemaVersion: 1,
              topic: "topic-" + (index % 37),
              title: "Synthetic evidence item " + index,
              body: sentence.repeat(4).slice(0, 360),
              sourceRefs: ["fixture-source-" + (index % 53), "fixture-batch-20261226"],
              confidence: 0.45 + (index % 50) / 100,
              tags: ["synthetic", "benchmark", "memory-" + (index % 19)],
              version: 0,
            },
          };
        });

        const individualBase = "/artifacts/layout-benchmark/individual/n" + count + "/";
        const aggregatePath = "/artifacts/layout-benchmark/dictionary/n" + count + ".json";
        const individualPaths = records.map(record => individualBase + record.id + ".json");
        const individualContents = records.map(record => JSON.stringify(record.value));
        const aggregateEntries = Object.fromEntries(records.map(record => [record.id, record.value]));
        const aggregateContent = JSON.stringify({
          schemaVersion: 1,
          syntheticFixture: true,
          entries: aggregateEntries,
        });

        const individualBytes = individualContents.reduce((sum, content) => sum + content.length, 0);
        const individualWriteStart = performance.now();
        for (let index = 0; index < records.length; index += 1) {
          const ok = await VFS.write(individualPaths[index], individualContents[index], {
            origin: "self",
            generatedBySelf: true,
            isScratchpad: false,
          });
          if (!ok) throw new Error("VFS rejected synthetic individual record " + individualPaths[index]);
        }
        const individualWriteMs = performance.now() - individualWriteStart;
        const individualCommitStart = performance.now();
        const individualCommit = await VFS.commitPathsToIndexedDB(individualPaths);
        const individualCommitMs = performance.now() - individualCommitStart;
        if (individualCommit?.status !== "COMMITTED" || individualCommit.count !== count) {
          throw new Error("Strict per-record IndexedDB commit did not confirm all records");
        }

        const aggregateWriteStart = performance.now();
        const aggregateWriteOk = await VFS.write(aggregatePath, aggregateContent, {
          origin: "self",
          generatedBySelf: true,
          isScratchpad: false,
        });
        if (!aggregateWriteOk) throw new Error("VFS rejected synthetic aggregate dictionary");
        const aggregateWriteMs = performance.now() - aggregateWriteStart;
        const aggregateCommitStart = performance.now();
        const aggregateCommit = await VFS.commitPathsToIndexedDB([aggregatePath]);
        const aggregateCommitMs = performance.now() - aggregateCommitStart;
        if (aggregateCommit?.status !== "COMMITTED" || aggregateCommit.count !== 1) {
          throw new Error("Strict aggregate IndexedDB commit did not confirm the dictionary");
        }

        const actualIndividualBytes = individualPaths.reduce((sum, filePath) => sum + VFS.files.get(filePath).size, 0);
        const actualAggregateBytes = VFS.files.get(aggregatePath).size;
        if (actualIndividualBytes !== individualBytes || actualAggregateBytes !== aggregateContent.length) {
          throw new Error("VFS accounting did not reconcile with serialized fixture content");
        }

        results.push({
          count,
          individualPaths,
          individualBase,
          aggregatePath,
          individualBytes,
          aggregateBytes: actualAggregateBytes,
          individualFileCount: count,
          aggregateFileCount: 1,
          individualWriteMs,
          individualCommitMs,
          aggregateWriteMs,
          aggregateCommitMs,
          individualCommittedCount: individualCommit.count,
          aggregateCommittedCount: aggregateCommit.count,
          records,
        });
        allPaths.push(...individualPaths, aggregatePath);
      }
    } finally {
      VFS.scheduleSave = originalScheduleSave;
    }

    const metadata = await VFS_IDB.getAllMetadata();
    const benchmarkMetadata = metadata.filter(file =>
      file.path.startsWith("/artifacts/layout-benchmark/"));
    const expectedCount = cohortSizes.reduce((sum, count) => sum + count + 1, 0);
    if (benchmarkMetadata.length !== expectedCount) {
      throw new Error("IndexedDB metadata count mismatch: expected " + expectedCount +
        " benchmark files, got " + benchmarkMetadata.length);
    }

    return {
      priorSize,
      priorFileCount,
      totalSeedDurationMs: performance.now() - started,
      benchmarkFileCount: benchmarkMetadata.length,
      benchmarkAccountedSize: benchmarkMetadata.reduce((sum, file) => sum + file.size, 0),
      cohorts: results.map(({ records, ...result }) => result),
    };
  }, { cohortSizes: COHORT_SIZES });

  // Reload proves both physical layouts survive app restart. Keep the same
  // isolated persistent profile; no real user profile is mounted or touched.
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted &&
    window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn), null, { timeout: 120_000 });
  await page.evaluate(async () => {
    window.isPaused = true;
    const bridge = window.Octopus?.workerBridge;
    bridge?.pause?.();
    if (typeof bridge?.waitForIdle === "function") await bridge.waitForIdle(30_000, 10);
  });

  const measured = await page.evaluate(async ({ cohorts, warmQueryCount, updateSampleCount }) => {
    const { VFS } = await import("/src/vfs.js");
    const { VFS_IDB } = await import("/src/vfs_idb.js");
    if (!VFS_IDB.db) throw new Error("IndexedDB connection did not survive application reload");

    const percentile = (values, p) => {
      const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
      if (!sorted.length) return null;
      const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
      return sorted[index];
    };
    const stats = values => ({
      count: values.length,
      p50Ms: percentile(values, 0.50),
      p95Ms: percentile(values, 0.95),
      meanMs: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
      maxMs: values.length ? Math.max(...values) : null,
    });
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const outputs = [];

    for (const cohort of cohorts) {
      const count = cohort.count;
      const firstId = "fact-000000";
      const firstIndividualPath = cohort.individualBase + firstId + ".json";
      const firstIndividualMeta = VFS.files.get(firstIndividualPath);
      const aggregateMeta = VFS.files.get(cohort.aggregatePath);
      check(Boolean(firstIndividualMeta && aggregateMeta), "fixture metadata missing after reload for n=" + count);
      check(firstIndividualMeta.content === null && aggregateMeta.content === null,
        "fixture content should be cold (metadata-only) immediately after reload for n=" + count);

      // Cold single-record access: one independent file read versus one whole
      // aggregate-file read plus JSON parse to retrieve the same logical item.
      let start = performance.now();
      const firstRaw = await VFS.read(firstIndividualPath);
      const firstRecord = JSON.parse(firstRaw);
      const individualColdSingleMs = performance.now() - start;
      check(firstRecord.topic === "topic-0", "individual cold single lookup returned incorrect data");

      start = performance.now();
      const aggregateRaw = await VFS.read(cohort.aggregatePath);
      const aggregateDocument = JSON.parse(aggregateRaw);
      const aggregateMap = new Map(Object.entries(aggregateDocument.entries));
      const aggregateColdSingleMs = performance.now() - start;
      check(aggregateMap.size === count && aggregateMap.has(firstId),
        "aggregate dictionary failed to hydrate all records from IndexedDB");

      // Full archive hydration: each individual file is read and parsed once.
      // The first item was read above and is included in the resulting Map.
      const individualMap = new Map([[firstId, firstRecord]]);
      start = performance.now();
      for (let index = 1; index < count; index += 1) {
        const id = "fact-" + String(index).padStart(6, "0");
        const raw = await VFS.read(cohort.individualBase + id + ".json");
        check(typeof raw === "string", "individual archive record missing: " + id);
        individualMap.set(id, JSON.parse(raw));
      }
      const individualFullHydrationMs = individualColdSingleMs + (performance.now() - start);
      const aggregateFullHydrationMs = aggregateColdSingleMs;
      check(individualMap.size === count && aggregateMap.size === count,
        "decoded logical record counts differ after hydration");

      // Identical in-memory Map lookup semantics, plus the VFS file-read path
      // for individual records (cache hit + parse on every access).
      const queryIds = Array.from({ length: warmQueryCount }, (_, index) =>
        "fact-" + String((index * 7919 + 17) % count).padStart(6, "0"));
      const individualMapLatencies = [];
      const aggregateMapLatencies = [];
      const individualVfsLatencies = [];
      for (const id of queryIds) {
        start = performance.now();
        const value = individualMap.get(id);
        const elapsed = performance.now() - start;
        check(Boolean(value), "individual in-memory Map lookup failed for " + id);
        individualMapLatencies.push(elapsed);

        start = performance.now();
        const aggregateValue = aggregateMap.get(id);
        const aggregateElapsed = performance.now() - start;
        check(Boolean(aggregateValue), "aggregate in-memory Map lookup failed for " + id);
        aggregateMapLatencies.push(aggregateElapsed);

        const filePath = cohort.individualBase + id + ".json";
        start = performance.now();
        const cached = await VFS.read(filePath);
        const parsed = JSON.parse(cached);
        const vfsElapsed = performance.now() - start;
        check(Boolean(parsed), "individual VFS cached read/parse failed for " + id);
        individualVfsLatencies.push(vfsElapsed);
      }

      // Single-record update cost includes encoding, VFS write, strict IndexedDB
      // commit and its read-back verification. File-per-record rewrites one
      // record; the aggregate layout rewrites the entire dictionary each time.
      const updateId = "fact-" + String(Math.floor(count / 2)).padStart(6, "0");
      const individualUpdatePath = cohort.individualBase + updateId + ".json";
      const individualUpdateLatencies = [];
      const aggregateUpdateLatencies = [];
      let individualUpdateBytes = 0;
      let aggregateUpdateBytes = 0;
      const originalScheduleSave = VFS.scheduleSave;
      VFS.scheduleSave = () => {};
      try {
        for (let version = 1; version <= updateSampleCount; version += 1) {
          const individualRecord = individualMap.get(updateId);
          individualRecord.version = version;
          individualRecord.updateMarker = "synthetic-update-" + version;
          const individualContent = JSON.stringify(individualRecord);
          start = performance.now();
          const individualOk = await VFS.write(individualUpdatePath, individualContent, {
            origin: "self", generatedBySelf: true, isScratchpad: false,
          });
          check(individualOk, "individual record update rejected by VFS");
          await VFS.commitPathsToIndexedDB([individualUpdatePath]);
          individualUpdateLatencies.push(performance.now() - start);
          individualUpdateBytes += individualContent.length;

          const aggregateRecord = aggregateMap.get(updateId);
          aggregateRecord.version = version;
          aggregateRecord.updateMarker = "synthetic-update-" + version;
          const aggregateContent = JSON.stringify({
            schemaVersion: 1,
            syntheticFixture: true,
            entries: Object.fromEntries(aggregateMap),
          });
          start = performance.now();
          const aggregateOk = await VFS.write(cohort.aggregatePath, aggregateContent, {
            origin: "self", generatedBySelf: true, isScratchpad: false,
          });
          check(aggregateOk, "aggregate dictionary update rejected by VFS");
          await VFS.commitPathsToIndexedDB([cohort.aggregatePath]);
          aggregateUpdateLatencies.push(performance.now() - start);
          aggregateUpdateBytes += aggregateContent.length;
        }
      } finally {
        VFS.scheduleSave = originalScheduleSave;
      }

      const individualStoredSize = VFS.files.get(individualUpdatePath).size;
      const aggregateStoredSize = VFS.files.get(cohort.aggregatePath).size;
      outputs.push({
        count,
        persistence: {
          individual: {
            fileCount: cohort.individualFileCount,
            contentUnits: cohort.individualBytes,
            meanRecordUnits: cohort.individualBytes / count,
            writeMs: cohort.individualWriteMs,
            strictCommitMs: cohort.individualCommitMs,
            committedRecords: cohort.individualCommittedCount,
          },
          aggregateDictionary: {
            fileCount: cohort.aggregateFileCount,
            contentUnits: cohort.aggregateBytes,
            meanRecordEquivalentUnits: cohort.aggregateBytes / count,
            writeMs: cohort.aggregateWriteMs,
            strictCommitMs: cohort.aggregateCommitMs,
            committedRecords: cohort.aggregateCommittedCount,
          },
          contentUnitRatioAggregateOverIndividual: cohort.aggregateBytes / cohort.individualBytes,
          indexedDbRecordReduction: 1 - (cohort.aggregateFileCount / cohort.individualFileCount),
        },
        reads: {
          coldSingleLookupMs: {
            individualOneFileReadAndParse: individualColdSingleMs,
            aggregateWholeDictionaryReadAndParse: aggregateColdSingleMs,
          },
          coldFullArchiveHydrationMs: {
            individualNFileReadsAndParses: individualFullHydrationMs,
            aggregateOneFileReadAndParse: aggregateFullHydrationMs,
            individualOverAggregate: individualFullHydrationMs / Math.max(0.001, aggregateFullHydrationMs),
          },
          warmInMemoryMapLookup: {
            individual: stats(individualMapLatencies),
            aggregate: stats(aggregateMapLatencies),
          },
          warmVfsReadAndParsePerRecord: stats(individualVfsLatencies),
        },
        singleRecordUpdates: {
          sampleCount: updateSampleCount,
          individualFile: {
            latency: stats(individualUpdateLatencies),
            totalContentUnitsRewritten: individualUpdateBytes,
            meanContentUnitsPerUpdate: individualUpdateBytes / updateSampleCount,
            finalStoredRecordUnits: individualStoredSize,
          },
          aggregateDictionary: {
            latency: stats(aggregateUpdateLatencies),
            totalContentUnitsRewritten: aggregateUpdateBytes,
            meanContentUnitsPerUpdate: aggregateUpdateBytes / updateSampleCount,
            finalStoredDictionaryUnits: aggregateStoredSize,
          },
          contentWriteAmplificationAggregateOverIndividual: aggregateUpdateBytes / Math.max(1, individualUpdateBytes),
          updateLatencyRatioAggregateOverIndividual:
            stats(aggregateUpdateLatencies).p50Ms / Math.max(0.001, stats(individualUpdateLatencies).p50Ms),
        },
      });
    }

    const metadata = await VFS_IDB.getAllMetadata();
    const benchMetadata = metadata.filter(file => file.path.startsWith("/artifacts/layout-benchmark/"));
    return {
      cohorts: outputs,
      finalBenchmarkFileCount: benchMetadata.length,
      finalBenchmarkContentUnits: benchMetadata.reduce((sum, file) => sum + file.size, 0),
      appVfsTotalSize: VFS.getTotalSize(),
      appVfsMetadataReconciles: VFS.getStorageDiagnostics().capacity.metadataSizeMatchesTrackedSize,
    };
  }, {
    cohorts: seed.cohorts,
    warmQueryCount: WARM_QUERY_COUNT,
    updateSampleCount: UPDATE_SAMPLE_COUNT,
  });

  // Final reload verifies that every update made it through IndexedDB.
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted &&
    window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn), null, { timeout: 120_000 });
  await page.evaluate(async () => {
    window.isPaused = true;
    const bridge = window.Octopus?.workerBridge;
    bridge?.pause?.();
    if (typeof bridge?.waitForIdle === "function") await bridge.waitForIdle(30_000, 10);
  });
  const persistenceCheck = await page.evaluate(async ({ cohorts }) => {
    const { VFS } = await import("/src/vfs.js");
    const results = [];
    for (const cohort of cohorts) {
      const id = "fact-" + String(Math.floor(cohort.count / 2)).padStart(6, "0");
      const file = await VFS.read(cohort.individualBase + id + ".json");
      const dictionary = JSON.parse(await VFS.read(cohort.aggregatePath));
      results.push({
        count: cohort.count,
        individualVersion: JSON.parse(file).version,
        dictionaryVersion: dictionary.entries[id].version,
        individualRecordCount: cohort.individualFileCount,
        dictionaryRecordCount: Object.keys(dictionary.entries).length,
      });
    }
    return results;
  }, { cohorts: seed.cohorts });
  for (const item of persistenceCheck) {
    assert.equal(item.individualVersion, UPDATE_SAMPLE_COUNT, "individual update did not survive final restart");
    assert.equal(item.dictionaryVersion, UPDATE_SAMPLE_COUNT, "dictionary update did not survive final restart");
    assert.equal(item.individualRecordCount, item.count);
    assert.equal(item.dictionaryRecordCount, item.count);
  }

  output = {
    ...output,
    status: "PASS",
    baseline: {
      sourceSha: SOURCE_SHA,
      appVfsFileCountBeforeFixture: seed.priorFileCount,
      appVfsContentUnitsBeforeFixture: seed.priorSize,
      syntheticBenchmarkFileCountAfterSeed: seed.benchmarkFileCount,
      syntheticBenchmarkContentUnitsAfterSeed: seed.benchmarkAccountedSize,
      totalSeedDurationMs: seed.totalSeedDurationMs,
      allWritesStrictlyCommitted: true,
    },
    cohortResults: measured.cohorts,
    final: {
      syntheticBenchmarkFileCount: measured.finalBenchmarkFileCount,
      syntheticBenchmarkContentUnits: measured.finalBenchmarkContentUnits,
      totalAppVfsContentUnits: measured.appVfsTotalSize,
      vfsMetadataAccountingReconciles: measured.appVfsMetadataReconciles,
    },
    persistenceAfterSecondReload: persistenceCheck,
    pageErrors,
    consoleErrors,
    interpretation: "Both layouts use the same synthetic logical records, VFS.write and strict IndexedDB commit/read-back. VFS content units measure serialized content only and exclude IndexedDB key/metadata overhead. The aggregate dictionary is loaded and parsed as a whole; individual records can be loaded lazily or all hydrated into an in-memory Map. Results describe this isolated browser/runtime, not a production workload. No production source, user profile or real memory was changed.",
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

assert.equal(output.status, "PASS", output.error || "VFS artifact layout benchmark failed");
assert.equal(output.final.vfsMetadataAccountingReconciles, true);
assert.equal(output.persistenceAfterSecondReload.length, COHORT_SIZES.length);
assert.equal(pageErrors.length, 0, "no uncaught browser errors during the benchmark");
assert.equal(consoleErrors.length, 0, "no browser console errors during the benchmark");

console.log("[VFS artifact layout benchmark] report saved:", OUTPUT_PATH);
console.log(JSON.stringify({
  sourceSha: SOURCE_SHA,
  baseline: output.baseline,
  cohortResults: output.cohortResults,
  final: output.final,
  persistenceAfterSecondReload: output.persistenceAfterSecondReload,
  pageErrors: pageErrors.length,
  consoleErrors: consoleErrors.length,
}, null, 2));
