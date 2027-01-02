import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const TARGET_URL = process.env.PAGES_URL || "http://127.0.0.1:4173/";
const SOURCE_SHA = process.env.VFS_RECALL_SOURCE_SHA || process.env.GITHUB_SHA || null;
const PROFILE_DIR = process.env.VFS_RECALL_PROFILE_DIR || "/tmp/logic-octopus-vfs-recall-pressure";
const OUTPUT_PATH = "artifacts/vfs-historical-recall-pressure/report.json";
const TOTAL_WEEKLY_FILES = 520;
const CHUNKS_PER_FILE = 64;
const CORPUS_SIZES = [16, 64, 128, 256, 512, 520];
const WARM_REPEATS = 3;
const COMMON_QUERY = "A silver observatory measured the recurring comet and recorded orbital evidence.";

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
    window.Octopus.ToolForge?.registry?.get?.("bit_recall_memory")?.fn &&
    window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn),
    null, { timeout: 120_000 });
  await page.evaluate(async () => {
    window.isPaused = true;
    const bridge = window.Octopus?.workerBridge;
    bridge?.pause?.();
    if (typeof bridge?.waitForIdle === "function") await bridge.waitForIdle(30_000, 10);
  });
}

function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const at = p => sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]
    : null;
  return {
    count: sorted.length,
    p50Ms: at(0.50),
    p95Ms: at(0.95),
    meanMs: sorted.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : null,
    maxMs: sorted.length ? Math.max(...sorted) : null,
  };
}

async function captureRetainedJsHeap(cdpSession) {
  const samples = [];
  for (let index = 0; index < 3; index += 1) {
    await cdpSession.send("HeapProfiler.collectGarbage");
    const usage = await cdpSession.send("Runtime.getHeapUsage");
    assert.ok(Number.isFinite(usage.usedSize), "Chromium must report used JavaScript heap size");
    samples.push({
      usedSizeBytes: usage.usedSize,
      totalSizeBytes: usage.totalSize,
      embedderHeapUsedBytes: usage.embedderHeapUsedSize,
      backingStorageBytes: usage.backingStorageSize,
    });
  }
  const medianOf = key => {
    const values = samples.map(sample => sample[key]).filter(Number.isFinite).sort((a, b) => a - b);
    return values.length ? values[Math.floor(values.length / 2)] : null;
  };
  return {
    method: "Chromium CDP HeapProfiler.collectGarbage + Runtime.getHeapUsage",
    sampleCount: samples.length,
    samples,
    medianUsedSizeBytes: medianOf("usedSizeBytes"),
    medianTotalSizeBytes: medianOf("totalSizeBytes"),
    medianEmbedderHeapUsedBytes: medianOf("embedderHeapUsedBytes"),
    medianBackingStorageBytes: medianOf("backingStorageBytes"),
  };
}

let output = {
  status: "FAIL",
  sourceSha: SOURCE_SHA,
  url: TARGET_URL,
  profileType: "isolated persistent Chromium profile with synthetic weekly archives including the 10-year cache-overflow boundary",
  totalWeeklyFiles: TOTAL_WEEKLY_FILES,
  chunksPerFile: CHUNKS_PER_FILE,
  corpusSizes: CORPUS_SIZES,
  warmRepeats: WARM_REPEATS,
  query: COMMON_QUERY,
  pageErrors,
  consoleErrors,
};

try {
  await waitForApp();
  const seed = await page.evaluate(async ({ totalFiles, chunksPerFile, query }) => {
    const { VFS } = await import("/src/vfs.js");
    const { VFS_IDB } = await import("/src/vfs_idb.js");
    if (!VFS_IDB.db) await VFS_IDB.init();
    if (!VFS_IDB.db) throw new Error("IndexedDB is unavailable; recall benchmark requires durable storage");

    const originalScheduleSave = VFS.scheduleSave;
    const priorSize = VFS._totalSize;
    const priorFileCount = VFS.files.size;
    VFS.scheduleSave = () => {};
    const weeklyPaths = [];
    let totalChunkTextUnits = 0;
    const pathsToCommit = [];
    const start = performance.now();

    try {
      // Tiny stable base files remain in the recall path but contribute no
      // chunks; this isolates the scaling of the weekly archive corpus.
      for (const [filePath, content] of [
        ["/memory/long_term.txt", "fixture"],
        ["/memory/scratchpad.txt", "fixture"],
      ]) {
        const ok = await VFS.write(filePath, content, {
          origin: "self", generatedBySelf: true, isScratchpad: filePath.includes("scratchpad"),
        });
        if (!ok) throw new Error("VFS rejected recall benchmark base file " + filePath);
        pathsToCommit.push(filePath);
      }

      const common = query.trim();
      for (let fileIndex = 0; fileIndex < totalFiles; fileIndex += 1) {
        const weekNumber = String(fileIndex + 1).padStart(3, "0");
        const filePath = "/memory/week_2099-W" + weekNumber + ".txt";
        const content = Array.from({ length: chunksPerFile }, (_, chunkIndex) => {
          return common + " Synthetic archive item " + fileIndex + "-" + chunkIndex +
            " retains a verified event detail for recall ranking and historical context.";
        }).join("\n\n");
        const ok = await VFS.write(filePath, content, {
          origin: "self", generatedBySelf: true, isScratchpad: false,
        });
        if (!ok) throw new Error("VFS rejected synthetic weekly archive " + filePath);
        const metadata = VFS.files.get(filePath);
        // Distinct deterministic file ages let the production recent-first
        // cache-admission sort select the newest archive files predictably.
        metadata.modified = Date.now() - (totalFiles - fileIndex) * 1000;
        weeklyPaths.push(filePath);
        pathsToCommit.push(filePath);
        totalChunkTextUnits += content.length;
      }

      const commit = await VFS.commitPathsToIndexedDB(pathsToCommit);
      if (commit?.status !== "COMMITTED" || commit.count !== pathsToCommit.length) {
        throw new Error("Strict IndexedDB seed commit did not confirm every archive file");
      }
    } finally {
      VFS.scheduleSave = originalScheduleSave;
    }

    const metadata = await VFS_IDB.getAllMetadata();
    const weeklyMetadata = metadata.filter(file => file.path.startsWith("/memory/week_2099-W"));
    if (weeklyMetadata.length !== totalFiles) {
      throw new Error("IndexedDB weekly archive metadata count mismatch");
    }
    return {
      priorFileCount,
      priorSize,
      seededFileCount: pathsToCommit.length,
      weeklyFileCount: weeklyMetadata.length,
      weeklyContentUnits: weeklyMetadata.reduce((sum, file) => sum + file.size, 0),
      totalChunkTextUnits,
      totalSeedDurationMs: performance.now() - start,
      weeklyPaths,
    };
  }, { totalFiles: TOTAL_WEEKLY_FILES, chunksPerFile: CHUNKS_PER_FILE, query: COMMON_QUERY });

  // Reload clears the process-local recall index and proves the weekly archive
  // is restored from IndexedDB before production-tool measurements begin.
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted &&
    window.Octopus.ToolForge?.registry?.get?.("bit_recall_memory")?.fn &&
    window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn),
    null, { timeout: 120_000 });
  await page.evaluate(async () => {
    window.isPaused = true;
    const bridge = window.Octopus?.workerBridge;
    bridge?.pause?.();
    if (typeof bridge?.waitForIdle === "function") await bridge.waitForIdle(30_000, 10);
  });

  const heapCdpSession = await context.newCDPSession(page);
  await heapCdpSession.send("HeapProfiler.enable");
  const heapBeforeRecall = await captureRetainedJsHeap(heapCdpSession);

  const measured = await page.evaluate(async ({ weeklyPaths, corpusSizes, warmRepeats, query }) => {
    const { VFS } = await import("/src/vfs.js");
    const { HierarchicalBinder } = await import("/src/HierarchicalBinder.js");
    const { bus } = await import("/src/bus.js");
    const recallTool = window.Octopus?.ToolForge?.registry?.get?.("bit_recall_memory");
    const diagnosticsTool = window.Octopus?.ToolForge?.registry?.get?.("vfs_storage_diagnostics");
    if (typeof recallTool?.fn !== "function" || typeof diagnosticsTool?.fn !== "function") {
      throw new Error("Native recall or diagnostic tool is not registered");
    }

    const originalRead = VFS.read;
    const originalList = VFS.list;
    const originalEncode = HierarchicalBinder.encodeSentenceSDR;
    let readCount = 0;
    let encodeCount = 0;
    let archiveReadPathCounts = new Map();
    let selectedPaths = weeklyPaths.slice(-corpusSizes[0]);
    const isWeeklyArchivePath = filePath =>
      typeof filePath === "string" && filePath.startsWith("/memory/week_2099-W");

    VFS.read = async function (filePath) {
      readCount++;
      if (isWeeklyArchivePath(filePath)) {
        archiveReadPathCounts.set(
          filePath,
          (archiveReadPathCounts.get(filePath) || 0) + 1,
        );
      }
      return originalRead.call(this, filePath);
    };
    VFS.list = function (prefix) {
      if (prefix === "/memory/week_") return selectedPaths.slice();
      if (prefix === "/memory/logs_") return [];
      return originalList.call(this, prefix);
    };
    HierarchicalBinder.encodeSentenceSDR = function (...args) {
      encodeCount++;
      return originalEncode.apply(this, args);
    };

    const readStats = () => {
      const encoded = diagnosticsTool.fn();
      const report = typeof encoded === "string" ? JSON.parse(encoded) : encoded;
      return report.historicalRecallCache;
    };
    const callRecall = async () => {
      readCount = 0;
      encodeCount = 0;
      archiveReadPathCounts = new Map();
      const start = performance.now();
      const result = await recallTool.fn(query);
      const durationMs = performance.now() - start;
      const reads = readCount;
      const encodes = encodeCount;
      const archivePathCounts = Object.fromEntries(
        [...archiveReadPathCounts.entries()].sort(([a], [b]) => a.localeCompare(b)),
      );
      const archiveReads = Object.values(archivePathCounts).reduce((sum, count) => sum + count, 0);
      if (typeof result !== "string" || !result.includes("Contextual Memory Recall")) {
        throw new Error("The registered production recall tool returned no contextual recall result");
      }
      return {
        durationMs,
        reads,
        nonArchiveReads: reads - archiveReads,
        archiveReads,
        archiveReadPathCounts: archivePathCounts,
        encodeCalls: encodes,
        archiveChunkEncodes: Math.max(0, encodes - 1),
        resultLength: result.length,
        resultPreview: result.slice(0, 1200),
      };
    };

    const cohorts = [];
    try {
      const basePathsPresent = VFS.files.has("/memory/long_term.txt") &&
        VFS.files.has("/memory/scratchpad.txt");
      if (!basePathsPresent) throw new Error("Stable long-term/scratchpad recall fixtures are missing");

      for (const count of corpusSizes) {
        selectedPaths = weeklyPaths.slice(-count);
        // Reset the process-local cache through the same write-invalidation
        // signal used by production before measuring an independent cold cohort.
        for (const filePath of ["/memory/long_term.txt", "/memory/scratchpad.txt", ...weeklyPaths]) {
          bus.emit("VFS_FILE_WRITTEN", { path: filePath });
        }
        const cold = await callRecall();
        const cacheAfterCold = readStats();
        const warm = [];
        for (let repeat = 0; repeat < warmRepeats; repeat += 1) {
          warm.push(await callRecall());
        }
        const cacheAfterWarm = readStats();

        const cachedWeeklyFileCount = Math.max(0, cacheAfterWarm.fileCount - 2);
        const expectedUncachedFiles = Math.max(0, count - cachedWeeklyFileCount);
        const expectedWarmArchiveEncodes = expectedUncachedFiles * 64;
        cohorts.push({
          weeklyArchiveFileCount: count,
          selectedWeeklyPaths: selectedPaths.slice(),
          logicalChunkCount: count * 64,
          cold,
          cacheAfterCold,
          warm,
          cacheAfterWarm,
          cachedWeeklyFileCount,
          expectedUncachedFiles,
          expectedWarmArchiveEncodes,
          warmArchiveEncodeCountsObserved: warm.map(item => item.archiveChunkEncodes),
          warmArchiveReadCountsObserved: warm.map(item => item.archiveReads),
        });
      }
    } finally {
      VFS.read = originalRead;
      VFS.list = originalList;
      HierarchicalBinder.encodeSentenceSDR = originalEncode;
    }
    return { cohorts };
  }, {
    weeklyPaths: seed.weeklyPaths,
    corpusSizes: CORPUS_SIZES,
    warmRepeats: WARM_REPEATS,
    query: COMMON_QUERY,
  });

  // Measure retained page-isolate heap after the final 520-week (10-year) cohort is warm.
  // Three forced-GC samples reduce noise from transient benchmark allocations.
  const heapAfterRecall = await captureRetainedJsHeap(heapCdpSession);
  await heapCdpSession.detach();
  const heapMeasurement = {
    beforeRecall: heapBeforeRecall,
    afterFullCorpusWarm: heapAfterRecall,
    retainedJsHeapDeltaBytes:
      heapAfterRecall.medianUsedSizeBytes - heapBeforeRecall.medianUsedSizeBytes,
    note: "This is total retained JavaScript heap for the page isolate after explicit GC, not a direct allocation trace of MemoryRecallIndex alone. The same seed, reload, cohort sequence and browser procedure are used in baseline and candidate runs.",
  };

  // Verify instrumentation and cache pressure empirically, not by source-only
  // assumptions: at 520 weekly files the 32,768-chunk cap is exceeded; larger
  // corpora should continue rereading and re-encoding uncached files on warm recall.
  // Preserve the measured cohorts before assertions so a failing artifact
  // contains per-path evidence instead of only a summary counter mismatch.
  output = { ...output, measured, heapMeasurement };

  for (const cohort of measured.cohorts) {
    const expectedColdPaths = [...cohort.selectedWeeklyPaths].sort();
    const actualColdPaths = Object.keys(cohort.cold.archiveReadPathCounts).sort();
    assert.deepEqual(actualColdPaths, expectedColdPaths,
      "cold recall should read exactly the selected weekly archive paths");
    for (const [filePath, count] of Object.entries(cohort.cold.archiveReadPathCounts)) {
      assert.equal(count, 1, "cold recall should read each selected weekly source once: " + filePath);
    }
    assert.equal(cohort.cold.archiveReads, cohort.weeklyArchiveFileCount,
      "cold recall should read each selected weekly source once");
    assert.equal(cohort.cold.archiveChunkEncodes, cohort.logicalChunkCount,
      "cold recall should encode each selected archive chunk exactly once");
    assert.equal(cohort.cacheAfterCold.chunkCount <= cohort.cacheAfterCold.maxChunks, true);
    assert.equal(cohort.cacheAfterCold.estimatedBytes <= cohort.cacheAfterCold.maxBytes, true);
    if (cohort.weeklyArchiveFileCount <= 64) {
      for (const warm of cohort.warm) {
        assert.equal(warm.archiveReads, 0, "a corpus within the chunk budget should be fully warm");
        assert.equal(Object.keys(warm.archiveReadPathCounts).length, 0,
          "a warm corpus within the chunk budget should perform no weekly archive reads");
        assert.equal(warm.archiveChunkEncodes, 0, "a corpus within the chunk budget should not re-encode chunks");
      }
    } else {
      for (const warm of cohort.warm) {
        assert.equal(warm.archiveReads, cohort.expectedUncachedFiles,
          "warm recall should expose the uncached weekly file count");
        assert.equal(Object.keys(warm.archiveReadPathCounts).length, cohort.expectedUncachedFiles,
          "warm recall should read only uncached weekly archive paths");
        for (const [filePath, count] of Object.entries(warm.archiveReadPathCounts)) {
          assert.equal(count, 1, "warm recall should read each uncached weekly source once: " + filePath);
        }
        assert.equal(warm.archiveChunkEncodes, cohort.expectedWarmArchiveEncodes,
          "warm recall should expose repeated chunk encoding outside the cache");
      }
    }
  }

  output = {
    ...output,
    status: "PASS",
    baseline: {
      sourceSha: SOURCE_SHA,
      appVfsFileCountBeforeFixture: seed.priorFileCount,
      appVfsContentUnitsBeforeFixture: seed.priorSize,
      syntheticWeeklyFileCount: seed.weeklyFileCount,
      syntheticWeeklyContentUnits: seed.weeklyContentUnits,
      syntheticLogicalChunks: TOTAL_WEEKLY_FILES * CHUNKS_PER_FILE,
      totalSeedDurationMs: seed.totalSeedDurationMs,
      allWritesStrictlyCommitted: true,
    },
    cohorts: measured.cohorts,
    heapMeasurement,
    interpretation: "This benchmark calls the real registered bit_recall_memory tool against synthetic weekly archive files in an isolated persistent browser profile. A query encode is subtracted from the encoder counter; archive reads/encodes are counted separately. VFS file contents and metadata persist across app reload; MemoryRecallIndex is process-local and therefore starts cold after reload. The retained-heap measurement uses Chromium CDP explicit garbage collection and Runtime.getHeapUsage before recall and after all cohorts are warm; it measures the whole page isolate, not only the cache. Results describe the current bounded-cache implementation and a controlled workload, not user archive content or a production latency forecast.",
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
}

assert.equal(output.status, "PASS", output.error || "historical recall pressure benchmark failed");
assert.equal(output.cohorts.length, CORPUS_SIZES.length);
assert.equal(pageErrors.length, 0, "no uncaught browser errors during historical recall benchmark");
assert.equal(consoleErrors.length, 0, "no browser console errors during historical recall benchmark");

console.log("[VFS historical recall pressure] report saved:", OUTPUT_PATH);
console.log(JSON.stringify({
  sourceSha: SOURCE_SHA,
  baseline: output.baseline,
  heapMeasurement: output.heapMeasurement,
  cohorts: output.cohorts.map(cohort => ({
    weeklyArchiveFileCount: cohort.weeklyArchiveFileCount,
    logicalChunkCount: cohort.logicalChunkCount,
    cold: cohort.cold,
    cacheAfterCold: cohort.cacheAfterCold,
    warm: cohort.warm.map(item => ({
      durationMs: item.durationMs,
      archiveReads: item.archiveReads,
      archiveChunkEncodes: item.archiveChunkEncodes,
    })),
    cacheAfterWarm: cohort.cacheAfterWarm,
  })),
  pageErrors: pageErrors.length,
  consoleErrors: consoleErrors.length,
}, null, 2));
