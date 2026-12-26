import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const TARGET_URL = process.env.PAGES_URL || "http://127.0.0.1:4173/";
const SOURCE_SHA = process.env.VFS_STORAGE_SOURCE_SHA || process.env.GITHUB_SHA || null;
const PROFILE_DIR = process.env.VFS_SHARD_PROFILE_DIR || "/tmp/logic-octopus-vfs-shard-benchmark";
const OUTPUT_PATH = "artifacts/vfs-artifact-shard-benchmark/report.json";
const RECORD_COUNT = 1000;
const SHARD_SIZES = [16, 64, 128];
const WARM_QUERY_COUNT = 500;
const UPDATE_SAMPLE_COUNT = 12;
const TARGET_ID = "fact-000500";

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

let output = {
  status: "FAIL",
  sourceSha: SOURCE_SHA,
  url: TARGET_URL,
  profileType: "isolated persistent Chromium profile; synthetic records only",
  recordCount: RECORD_COUNT,
  shardSizes: SHARD_SIZES,
  warmQueryCount: WARM_QUERY_COUNT,
  updateSampleCount: UPDATE_SAMPLE_COUNT,
  targetId: TARGET_ID,
  pageErrors,
  consoleErrors,
};

try {
  await waitForApp();
  const seed = await page.evaluate(async ({ recordCount, shardSizes }) => {
    const { VFS } = await import("/src/vfs.js");
    const { VFS_IDB } = await import("/src/vfs_idb.js");
    if (!VFS_IDB.db) await VFS_IDB.init();
    if (!VFS_IDB.db) throw new Error("IndexedDB is unavailable; benchmark requires durable browser persistence");

    const originalScheduleSave = VFS.scheduleSave;
    const priorSize = VFS._totalSize;
    const priorFileCount = VFS.files.size;
    VFS.scheduleSave = () => {};

    const records = Array.from({ length: recordCount }, (_, index) => {
      const id = "fact-" + String(index).padStart(6, "0");
      const sentence = "Synthetic memory entry " + index +
        " records a controlled benchmark fact with provenance and a modest contextual description. ";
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
    const allEntries = Object.fromEntries(records.map(record => [record.id, record.value]));
    const layouts = [];

    function addLayout(name, kind, files) {
      layouts.push({ name, kind, files });
    }

    const individualFiles = records.map(record => ({
      path: "/artifacts/layout-shard-benchmark/individual/" + record.id + ".json",
      content: JSON.stringify(record.value),
    }));
    addLayout("individual", "individual", individualFiles);

    for (const shardSize of shardSizes) {
      const files = [];
      for (let offset = 0; offset < recordCount; offset += shardSize) {
        const entries = Object.fromEntries(records.slice(offset, offset + shardSize)
          .map(record => [record.id, record.value]));
        const shardId = String(Math.floor(offset / shardSize)).padStart(4, "0");
        files.push({
          path: "/artifacts/layout-shard-benchmark/shard-" + shardSize + "/shard-" + shardId + ".json",
          content: JSON.stringify({
            schemaVersion: 1,
            syntheticFixture: true,
            entries,
          }),
        });
      }
      addLayout("shard_" + shardSize, "shard", files);
    }

    addLayout("monolithic", "monolithic", [{
      path: "/artifacts/layout-shard-benchmark/monolithic/dictionary.json",
      content: JSON.stringify({
        schemaVersion: 1,
        syntheticFixture: true,
        entries: allEntries,
      }),
    }]);

    const started = performance.now();
    const results = [];
    let globalFileCount = 0;
    let globalContentUnits = 0;

    try {
      for (const layout of layouts) {
        const writeStart = performance.now();
        for (const file of layout.files) {
          const ok = await VFS.write(file.path, file.content, {
            origin: "self",
            generatedBySelf: true,
            isScratchpad: false,
          });
          if (!ok) throw new Error("VFS rejected synthetic layout file: " + file.path);
        }
        const writeMs = performance.now() - writeStart;

        const paths = layout.files.map(file => file.path);
        const commitStart = performance.now();
        const commit = await VFS.commitPathsToIndexedDB(paths);
        const commitMs = performance.now() - commitStart;
        if (commit?.status !== "COMMITTED" || commit.count !== paths.length) {
          throw new Error("Strict IndexedDB commit did not confirm layout " + layout.name);
        }

        const contentUnits = paths.reduce((sum, filePath) => sum + VFS.files.get(filePath).size, 0);
        const serializedUnits = layout.files.reduce((sum, file) => sum + file.content.length, 0);
        if (contentUnits !== serializedUnits) {
          throw new Error("VFS content accounting did not reconcile for " + layout.name);
        }
        globalFileCount += paths.length;
        globalContentUnits += contentUnits;

        const targetFile = layout.kind === "individual"
          ? layout.files.find(file => file.path.endsWith("/" + "fact-000500.json"))
          : layout.files.find(file => {
              const parsed = JSON.parse(file.content);
              return Object.prototype.hasOwnProperty.call(parsed.entries, "fact-000500");
            });
        if (!targetFile) throw new Error("Target record missing from layout " + layout.name);

        results.push({
          name: layout.name,
          kind: layout.kind,
          shardSize: layout.kind === "shard" ? Number(layout.name.slice("shard_".length)) : null,
          fileCount: paths.length,
          contentUnits,
          contentUnitsPerRecord: contentUnits / recordCount,
          writeMs,
          strictCommitMs: commitMs,
          committedRecordCount: commit.count,
          paths,
          targetPath: targetFile.path,
        });
      }
    } finally {
      VFS.scheduleSave = originalScheduleSave;
    }

    const metadata = await VFS_IDB.getAllMetadata();
    const benchmarkMetadata = metadata.filter(file =>
      file.path.startsWith("/artifacts/layout-shard-benchmark/"));
    if (benchmarkMetadata.length !== globalFileCount) {
      throw new Error("IndexedDB metadata count mismatch for benchmark files");
    }

    return {
      priorSize,
      priorFileCount,
      totalSeedDurationMs: performance.now() - started,
      benchmarkFileCount: globalFileCount,
      benchmarkContentUnits: globalContentUnits,
      layouts: results,
    };
  }, { recordCount: RECORD_COUNT, shardSizes: SHARD_SIZES });

  // App restart verifies that each physical layout is durable and begins cold.
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted &&
    window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn), null, { timeout: 120_000 });
  await page.evaluate(async () => {
    window.isPaused = true;
    const bridge = window.Octopus?.workerBridge;
    bridge?.pause?.();
    if (typeof bridge?.waitForIdle === "function") await bridge.waitForIdle(30_000, 10);
  });

  const measured = await page.evaluate(async ({ layouts, recordCount, warmQueryCount, updateSampleCount, targetId }) => {
    const { VFS } = await import("/src/vfs.js");
    const { VFS_IDB } = await import("/src/vfs_idb.js");
    if (!VFS_IDB.db) throw new Error("IndexedDB connection did not survive app reload");

    const pct = (values, p) => {
      const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
      if (!sorted.length) return null;
      return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
    };
    const stats = values => ({
      count: values.length,
      p50Ms: pct(values, 0.50),
      p95Ms: pct(values, 0.95),
      meanMs: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
      maxMs: values.length ? Math.max(...values) : null,
    });
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const outputs = [];

    for (const layout of layouts) {
      const targetMeta = VFS.files.get(layout.targetPath);
      check(Boolean(targetMeta), "layout target path missing after restart: " + layout.name);
      check(targetMeta.content === null, "layout target content should start cold: " + layout.name);

      const loadedByPath = new Map();
      const wholeArchive = new Map();
      let start = performance.now();
      const targetRaw = await VFS.read(layout.targetPath);
      const targetDocument = JSON.parse(targetRaw);
      const targetEntries = layout.kind === "individual"
        ? new Map([[targetId, targetDocument]])
        : new Map(Object.entries(targetDocument.entries));
      loadedByPath.set(layout.targetPath, targetEntries);
      for (const [id, value] of targetEntries) wholeArchive.set(id, value);
      const coldSingleLookupMs = performance.now() - start;
      check(wholeArchive.has(targetId), "cold target lookup returned no result for " + layout.name);

      start = performance.now();
      for (const filePath of layout.paths) {
        if (filePath === layout.targetPath) continue;
        const raw = await VFS.read(filePath);
        check(typeof raw === "string", "persisted content missing: " + filePath);
        const document = JSON.parse(raw);
        const entries = layout.kind === "individual"
          ? new Map([[filePath.match(/(fact-\d+)\.json$/)[1], document]])
          : new Map(Object.entries(document.entries));
        loadedByPath.set(filePath, entries);
        for (const [id, value] of entries) wholeArchive.set(id, value);
      }
      const coldFullHydrationMs = coldSingleLookupMs + (performance.now() - start);
      check(wholeArchive.size === recordCount,
        "decoded logical record count mismatch in " + layout.name + ": " + wholeArchive.size);

      const queryIds = Array.from({ length: warmQueryCount }, (_, index) =>
        "fact-" + String((index * 7919 + 17) % recordCount).padStart(6, "0"));
      const warmLatencies = [];
      for (const id of queryIds) {
        start = performance.now();
        const value = wholeArchive.get(id);
        const elapsed = performance.now() - start;
        check(Boolean(value), "warm map lookup failed for " + id + " in " + layout.name);
        warmLatencies.push(elapsed);
      }

      const targetGroup = loadedByPath.get(layout.targetPath);
      const updateLatencies = [];
      let rewrittenUnits = 0;
      const originalScheduleSave = VFS.scheduleSave;
      VFS.scheduleSave = () => {};
      try {
        for (let version = 1; version <= updateSampleCount; version += 1) {
          const value = targetGroup.get(targetId);
          check(Boolean(value), "target group missing during update in " + layout.name);
          value.version = version;
          value.updateMarker = "synthetic-shard-update-" + version;

          const content = layout.kind === "individual"
            ? JSON.stringify(value)
            : JSON.stringify({
                schemaVersion: 1,
                syntheticFixture: true,
                entries: Object.fromEntries(targetGroup),
              });

          start = performance.now();
          const ok = await VFS.write(layout.targetPath, content, {
            origin: "self", generatedBySelf: true, isScratchpad: false,
          });
          check(ok, "VFS write rejected for update in " + layout.name);
          await VFS.commitPathsToIndexedDB([layout.targetPath]);
          updateLatencies.push(performance.now() - start);
          rewrittenUnits += content.length;
        }
      } finally {
        VFS.scheduleSave = originalScheduleSave;
      }

      outputs.push({
        name: layout.name,
        kind: layout.kind,
        shardSize: layout.shardSize,
        fileCount: layout.fileCount,
        contentUnits: layout.contentUnits,
        contentUnitsPerRecord: layout.contentUnitsPerRecord,
        writeMs: layout.writeMs,
        strictCommitMs: layout.strictCommitMs,
        reads: {
          coldSingleLookupMs,
          coldFullArchiveHydrationMs: coldFullHydrationMs,
          warmInMemoryMapLookup: stats(warmLatencies),
        },
        singleRecordUpdates: {
          sampleCount: updateSampleCount,
          latency: stats(updateLatencies),
          totalContentUnitsRewritten: rewrittenUnits,
          meanContentUnitsPerUpdate: rewrittenUnits / updateSampleCount,
          finalStoredTargetFileUnits: VFS.files.get(layout.targetPath).size,
          amplificationOverIndividual: null,
        },
      });
    }

    const individual = outputs.find(layout => layout.name === "individual");
    for (const layout of outputs) {
      layout.singleRecordUpdates.amplificationOverIndividual =
        layout.singleRecordUpdates.totalContentUnitsRewritten /
        Math.max(1, individual.singleRecordUpdates.totalContentUnitsRewritten);
    }
    const metadata = await VFS_IDB.getAllMetadata();
    const benchmarkMetadata = metadata.filter(file =>
      file.path.startsWith("/artifacts/layout-shard-benchmark/"));
    return {
      layouts: outputs,
      finalBenchmarkFileCount: benchmarkMetadata.length,
      finalBenchmarkContentUnits: benchmarkMetadata.reduce((sum, file) => sum + file.size, 0),
      totalAppVfsContentUnits: VFS.getTotalSize(),
      vfsMetadataAccountingReconciles: VFS.getStorageDiagnostics().capacity.metadataSizeMatchesTrackedSize,
    };
  }, {
    layouts: seed.layouts,
    recordCount: RECORD_COUNT,
    warmQueryCount: WARM_QUERY_COUNT,
    updateSampleCount: UPDATE_SAMPLE_COUNT,
    targetId: TARGET_ID,
  });

  // Final restart confirms every modified record has its final version.
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted &&
    window.Octopus.ToolForge?.registry?.get?.("vfs_storage_diagnostics")?.fn), null, { timeout: 120_000 });
  await page.evaluate(async () => {
    window.isPaused = true;
    const bridge = window.Octopus?.workerBridge;
    bridge?.pause?.();
    if (typeof bridge?.waitForIdle === "function") await bridge.waitForIdle(30_000, 10);
  });
  const persistenceCheck = await page.evaluate(async ({ layouts, targetId }) => {
    const { VFS } = await import("/src/vfs.js");
    const results = [];
    for (const layout of layouts) {
      const document = JSON.parse(await VFS.read(layout.targetPath));
      const value = layout.kind === "individual" ? document : document.entries[targetId];
      results.push({
        name: layout.name,
        version: value?.version ?? null,
        targetFound: Boolean(value),
      });
    }
    return results;
  }, { layouts: seed.layouts, targetId: TARGET_ID });

  for (const item of persistenceCheck) {
    assert.equal(item.version, UPDATE_SAMPLE_COUNT, "updated record failed restart persistence in " + item.name);
    assert.equal(item.targetFound, true);
  }

  output = {
    ...output,
    status: "PASS",
    baseline: {
      sourceSha: SOURCE_SHA,
      appVfsFileCountBeforeFixture: seed.priorFileCount,
      appVfsContentUnitsBeforeFixture: seed.priorSize,
      syntheticBenchmarkFileCountAfterSeed: seed.benchmarkFileCount,
      syntheticBenchmarkContentUnitsAfterSeed: seed.benchmarkContentUnits,
      totalSeedDurationMs: seed.totalSeedDurationMs,
      allWritesStrictlyCommitted: true,
    },
    layoutResults: measured.layouts,
    final: {
      syntheticBenchmarkFileCount: measured.finalBenchmarkFileCount,
      syntheticBenchmarkContentUnits: measured.finalBenchmarkContentUnits,
      totalAppVfsContentUnits: measured.totalAppVfsContentUnits,
      vfsMetadataAccountingReconciles: measured.vfsMetadataAccountingReconciles,
    },
    persistenceAfterSecondReload: persistenceCheck,
    pageErrors,
    consoleErrors,
    interpretation: "All variants contain identical synthetic logical records and use VFS.write plus strict IndexedDB commit/read-back. Sharded and monolithic variants read/parse the entire file group when first accessed; individual files can be read lazily. Content units exclude IndexedDB key/metadata overhead. Timer resolution is coarse for sub-millisecond warm Map lookup. This is a controlled isolated browser workload, not production user data. No production source, user profile or real memory was changed.",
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

assert.equal(output.status, "PASS", output.error || "VFS artifact shard benchmark failed");
assert.equal(output.final.vfsMetadataAccountingReconciles, true);
assert.equal(output.persistenceAfterSecondReload.length, SHARD_SIZES.length + 2);
assert.equal(pageErrors.length, 0, "no uncaught browser errors during shard benchmark");
assert.equal(consoleErrors.length, 0, "no browser console errors during shard benchmark");

console.log("[VFS artifact shard benchmark] report saved:", OUTPUT_PATH);
console.log(JSON.stringify({
  sourceSha: SOURCE_SHA,
  baseline: output.baseline,
  layoutResults: output.layoutResults,
  final: output.final,
  persistenceAfterSecondReload: output.persistenceAfterSecondReload,
  pageErrors: pageErrors.length,
  consoleErrors: consoleErrors.length,
}, null, 2));
