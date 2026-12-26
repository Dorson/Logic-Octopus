import test from "node:test";
import assert from "node:assert/strict";
import { VFS } from "../src/vfs.js";
import { projectVfsStorageGrowth } from "./vfs_storage_growth_model.mjs";
import { registerLogicTools } from "../src/tools/LogicTools.js";

const RESTORE_KEYS = [
  "files",
  "_totalSize",
  "_mutationTelemetry",
  "_mutationSequence",
  "_dirtySet",
  "_cacheQueue",
  "_cacheSize",
  "semanticIndex",
  "_acquireLock",
  "_addToCache",
  "scheduleSave",
  "_cleanSemanticIndex",
  "_scheduleSemanticIndex",
  "read",
  "write",
  "append",
  "delete",
  "writeIfUnchanged",
  "deleteManyIfUnchanged",
  "commitPathsToIndexedDB",
  "save"
];

function snapshotVfs(t) {
  const values = Object.fromEntries(RESTORE_KEYS.map(key => [key, VFS[key]]));
  t.after(() => {
    for (const key of RESTORE_KEYS) VFS[key] = values[key];
  });
}

function metadata(path, content, modified = 100) {
  return {
    path,
    content,
    size: content.length,
    created: modified - 10,
    modified,
    type: "text/plain",
    origin: "system",
    isScratchpad: path === "/memory/scratchpad.txt",
    generatedBySelf: true
  };
}

test("storage diagnostics are read-only and classify current VFS files by lifecycle", async t => {
  snapshotVfs(t);
  const rows = [
    ["/memory/scratchpad.txt", metadata("/memory/scratchpad.txt", "scratch")],
    ["/memory/logs_2026-12-18.txt", metadata("/memory/logs_2026-12-18.txt", "daily-log")],
    ["/memory/week_2026-W51.txt", metadata("/memory/week_2026-W51.txt", "weekly")],
    ["/memory/long_term.txt", metadata("/memory/long_term.txt", "long-term-memory")],
    ["/memory/semantic_lexical_index.json", metadata("/memory/semantic_lexical_index.json", "{}")],
    ["/cache/temporary.bin", metadata("/cache/temporary.bin", "tmp")],
    ["/goals/completed.txt", metadata("/goals/completed.txt", "audit")],
    ["/documents/user-notes.txt", metadata("/documents/user-notes.txt", "user")],
    ["/memory/other-internal.txt", metadata("/memory/other-internal.txt", "internal")]
  ];
  VFS.files = new Map(rows);
  VFS._totalSize = rows.reduce((sum, [, file]) => sum + file.size, 0);
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;
  VFS._cacheQueue = ["/cache/temporary.bin"];
  VFS._cacheSize = 3;

  let reads = 0;
  let writes = 0;
  let appends = 0;
  let deletes = 0;
  let strictCommits = 0;
  VFS.read = async () => { reads++; throw new Error("diagnostics must not read file content"); };
  VFS.write = async () => { writes++; throw new Error("diagnostics must not write"); };
  VFS.append = async () => { appends++; throw new Error("diagnostics must not append"); };
  VFS.delete = async () => { deletes++; throw new Error("diagnostics must not delete"); };
  VFS.writeIfUnchanged = async () => { writes++; throw new Error("diagnostics must not replace"); };
  VFS.deleteManyIfUnchanged = async () => { deletes++; throw new Error("diagnostics must not conditionally delete"); };
  VFS.commitPathsToIndexedDB = async () => { strictCommits++; throw new Error("diagnostics must not commit"); };
  VFS.save = async () => { strictCommits++; throw new Error("diagnostics must not save"); };

  const beforeFiles = VFS.files;
  const beforeSize = VFS._totalSize;
  const beforeHistory = VFS._mutationTelemetry;
  const report = VFS.getStorageDiagnostics({ topFiles: 3 });

  assert.equal(report.fileCount, rows.length);
  assert.equal(report.capacity.accountedSize, beforeSize);
  assert.equal(report.capacity.metadataSizeTotal, beforeSize);
  assert.equal(report.capacity.metadataSizeMatchesTrackedSize, true);
  assert.equal(report.sizeAccounting, "string length for text; byteLength for binary");
  assert.equal(report.source.includes("does not query browser quota"), true);

  const groups = new Map(report.classes.map(group => [group.storageClass, group]));
  assert.equal(groups.get("working_memory").fileCount, 1);
  assert.equal(groups.get("episodic_daily").fileCount, 1);
  assert.equal(groups.get("episodic_weekly").fileCount, 1);
  assert.equal(groups.get("long_term_journal").fileCount, 1);
  assert.equal(groups.get("derived_index").fileCount, 1);
  assert.equal(groups.get("ephemeral_cache").fileCount, 1);
  assert.equal(groups.get("operational_audit").fileCount, 1);
  assert.equal(groups.get("user_or_unclassified").fileCount, 1);
  assert.equal(groups.get("other_internal").fileCount, 1);

  assert.equal(report.episodicBacklog.dailyFileCount, 1);
  assert.equal(report.episodicBacklog.weeklyFileCount, 1);
  assert.equal(report.episodicBacklog.dailyLogWeeks.length, 1);
  assert.equal(report.episodicBacklog.dailyLogWeeks[0].weekKey, "2026-W51");
  assert.equal(report.episodicBacklog.dailyLogWeeks[0].weeklyArchiveExists, true);
  assert.equal(report.episodicBacklog.dailyLogWeeks[0].belowThreeDailyFiles, true);
  assert.equal(report.episodicBacklog.weeksBelowThreeDailyFiles, 1);
  assert.equal(report.episodicBacklog.weeksWithWeeklyArchiveAndRemainingDailyFiles, 1);
  assert.deepEqual(report.fileAge.oldestModified, report.fileAge.newestModified,
    "one-file metadata snapshot is both the oldest and newest file");
  assert.equal(report.largestFiles.length, 3);
  assert.ok(report.largestFiles[0].accountedSize >= report.largestFiles[1].accountedSize);
  assert.equal(report.recentMutations.sampledEventCount, 0);
  assert.equal(report.contentCache.queuedPathCount, 1);
  assert.equal(report.contentCache.residentFileCount, 1);
  assert.equal(report.contentCache.trackedBytes, 3);
  assert.equal(report.contentCache.residentMetadataBytes, 3);
  assert.equal(report.contentCache.trackedBytesMatchResidentMetadata, true);

  assert.equal(reads + writes + appends + deletes + strictCommits, 0);
  assert.equal(VFS.files, beforeFiles);
  assert.equal(VFS._totalSize, beforeSize);
  assert.equal(VFS._mutationTelemetry, beforeHistory,
    "diagnostics do not record themselves as mutations");
});

test("bounded mutation telemetry records actual write, append, conditional replace and delete operations", async t => {
  snapshotVfs(t);
  const scratch = metadata("/memory/scratchpad.txt", "source");
  const daily = metadata("/memory/logs_2026-12-19.txt", "daily");
  VFS.files = new Map([
    [scratch.path, scratch],
    [daily.path, daily]
  ]);
  VFS._totalSize = scratch.size + daily.size;
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;
  VFS._dirtySet = new Set();
  VFS._cacheQueue = [];
  VFS._cacheSize = 0;
  VFS.semanticIndex = new Map();
  VFS._acquireLock = async () => () => {};
  VFS._addToCache = () => {};
  VFS.scheduleSave = () => {};
  VFS._cleanSemanticIndex = () => {};
  VFS._scheduleSemanticIndex = () => {};

  assert.equal(await VFS.write("/memory/logs_2026-12-20.txt", "new daily"), true);
  assert.equal(await VFS.append("/memory/scratchpad.txt", "-appended"), true);

  const afterAppend = VFS.files.get("/memory/scratchpad.txt");
  const stale = await VFS.writeIfUnchanged(
    "/memory/scratchpad.txt",
    { modified: -1, size: afterAppend.size, content: afterAppend.content },
    "stale replacement",
  );
  assert.equal(stale, false, "stale conditional replacement is counted as rejected");
  assert.equal(
    VFS.files.get("/memory/scratchpad.txt").content,
    afterAppend.content,
    "the rejected stale replacement leaves the current file content unchanged",
  );

  const expected = {
    modified: afterAppend.modified,
    size: afterAppend.size,
    content: afterAppend.content
  };
  assert.equal(await VFS.writeIfUnchanged(
    "/memory/scratchpad.txt",
    expected,
    "updated",
  ), true);

  const dailySnapshot = VFS.files.get("/memory/logs_2026-12-20.txt");
  const retirement = await VFS.deleteManyIfUnchanged([{
    path: dailySnapshot.path,
    modified: dailySnapshot.modified,
    size: dailySnapshot.size,
    content: dailySnapshot.content
  }]);
  assert.deepEqual(retirement, {
    deleted: [dailySnapshot.path],
    retained: []
  });
  assert.equal(await VFS.delete("/memory/scratchpad.txt"), true);

  const events = VFS._mutationTelemetry;
  assert.deepEqual(events.map(event => event.operation), [
    "write",
    "append",
    "conditional_replace",
    "conditional_replace",
    "conditional_delete",
    "delete"
  ]);
  assert.deepEqual(events.map(event => event.success), [
    true, true, false, true, true, true
  ]);
  assert.equal(events[0].storageClass, "episodic_daily");
  assert.equal(events[1].storageClass, "working_memory");
  assert.equal(events[2].success, false);
  assert.equal(events[2].newSize, "stale replacement".length);
  assert.equal(events[4].deltaSize < 0, true);
  assert.equal(events[5].newSize, 0);

  const report = VFS.getStorageDiagnostics();
  const recent = new Map(report.recentMutations.byClass.map(group => [group.storageClass, group]));
  assert.equal(report.recentMutations.sampledEventCount, 6);
  assert.equal(recent.get("episodic_daily").operations.write, 1);
  assert.equal(recent.get("episodic_daily").operations.conditional_delete, 1);
  assert.equal(recent.get("working_memory").operations.append, 1);
  assert.equal(recent.get("working_memory").operations.conditional_replace, 2);
  assert.equal(recent.get("working_memory").rejectedOrStale, 1);
  assert.equal(recent.get("working_memory").operations.delete, 1);
  assert.equal(recent.get("working_memory").netDeltaSize, -6,
    "rejected attempted deltas must not be counted as actual storage growth");
  assert.equal(recent.get("working_memory").positiveDeltaSize, 9);
  assert.equal(recent.get("working_memory").negativeDeltaSize, 15);
  assert.ok(Number.isFinite(recent.get("working_memory").eventsPerMinute));
  assert.ok(Number.isFinite(recent.get("working_memory").netDeltaPerMinute));
  assert.ok(report.recentMutations.observedWindowMs >= 1);
  assert.equal(JSON.stringify(events).includes("source-appended"), false,
    "mutation telemetry contains no file contents");
});

test("VFS content-cache accounting follows resident file size across write, conditional replace and append", async t => {
  snapshotVfs(t);
  const path = "/memory/cache-overwrite-accounting.txt";
  const initial = metadata(path, "seed-content");
  VFS.files = new Map([[path, initial]]);
  VFS._totalSize = initial.size;
  VFS._cacheQueue = [path];
  VFS._cacheSize = initial.size;
  VFS._dirtySet = new Set();
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;
  VFS._acquireLock = async () => () => {};
  VFS.scheduleSave = () => {};
  VFS._cleanSemanticIndex = () => {};
  VFS._scheduleSemanticIndex = () => {};

  const assertCacheMatchesResidentFiles = (label) => {
    const report = VFS.getStorageDiagnostics();
    assert.equal(
      report.contentCache.trackedBytes,
      report.contentCache.residentMetadataBytes,
      label + ": tracked cache bytes must equal resident metadata bytes",
    );
    assert.equal(report.contentCache.trackedBytesMatchResidentMetadata, true, label);
    assert.equal(VFS._totalSize, VFS.files.get(path).size, label + ": persistent VFS total remains independent and accurate");
    assert.deepEqual(VFS._cacheQueue, [path], label + ": overwritten path stays resident and LRU-tracked");
  };

  assertCacheMatchesResidentFiles("initial resident file");

  const larger = "replacement-content-that-is-larger";
  assert.equal(await VFS.write(path, larger), true);
  assert.equal(VFS.files.get(path).size, larger.length);
  assert.equal(VFS._cacheSize, larger.length, "write growth must add only the size delta");
  assertCacheMatchesResidentFiles("larger write overwrite");

  const smaller = "small";
  assert.equal(await VFS.write(path, smaller), true);
  assert.equal(VFS.files.get(path).size, smaller.length);
  assert.equal(VFS._cacheSize, smaller.length, "write shrink must subtract the size delta");
  assertCacheMatchesResidentFiles("smaller write overwrite");

  const beforeSameSize = VFS.files.get(path);
  const sameSizeReplacement = "equal";
  assert.equal(sameSizeReplacement.length, beforeSameSize.size);
  assert.equal(await VFS.write(path, sameSizeReplacement), true);
  assert.equal(VFS._cacheSize, sameSizeReplacement.length, "same-size write must not drift");
  assertCacheMatchesResidentFiles("same-size write overwrite");

  const beforeConditional = VFS.files.get(path);
  const conditionalReplacement = "conditional-replacement-with-more-bytes";
  assert.equal(await VFS.writeIfUnchanged(path, {
    modified: beforeConditional.modified,
    size: beforeConditional.size,
    content: beforeConditional.content,
  }, conditionalReplacement), true);
  assert.equal(VFS._cacheSize, conditionalReplacement.length, "conditional replacement must add only the size delta");
  assertCacheMatchesResidentFiles("larger conditional replacement");

  const appendSuffix = "-append-growth";
  assert.equal(await VFS.append(path, appendSuffix), true);
  const appended = conditionalReplacement + appendSuffix;
  assert.equal(VFS.files.get(path).size, appended.length);
  assert.equal(VFS._cacheSize, appended.length, "append must add only the appended size delta");
  assertCacheMatchesResidentFiles("append growth");

  const staleSnapshot = VFS.files.get(path);
  assert.equal(await VFS.writeIfUnchanged(path, {
    modified: staleSnapshot.modified - 1,
    size: staleSnapshot.size,
    content: staleSnapshot.content,
  }, "stale-write"), false);
  assert.equal(VFS._cacheSize, appended.length, "rejected stale replacement must not affect cache accounting");
  assertCacheMatchesResidentFiles("rejected stale conditional replacement");

  assert.equal(await VFS.read(path), appended, "cache hit should still return the replacement content");
  assert.equal(VFS._cacheSize, appended.length, "cache hit is an LRU touch, not a byte mutation");
  assertCacheMatchesResidentFiles("resident read touch");

  const successfulMutationEvents = VFS._mutationTelemetry.filter(event => event.success === true);
  assert.deepEqual(successfulMutationEvents.map(event => event.operation), [
    "write",
    "write",
    "write",
    "conditional_replace",
    "append",
  ]);
  assert.equal(
    VFS._mutationTelemetry.filter(event => event.success === false).length,
    1,
    "stale conditional replacement is recorded as rejected without changing cache bytes",
  );
});

test("storage diagnostics expose stale VFS content-cache byte accounting", t => {
  snapshotVfs(t);
  const a = metadata("/memory/a.txt", "a-content");
  const b = metadata("/memory/b.txt", "larger-content");
  VFS.files = new Map([[a.path, a], [b.path, b]]);
  VFS._totalSize = a.size + b.size;
  VFS._cacheQueue = [a.path, b.path];
  VFS._cacheSize = a.size + 1;

  const report = VFS.getStorageDiagnostics();

  assert.equal(report.contentCache.queuedPathCount, 2);
  assert.equal(report.contentCache.residentFileCount, 2);
  assert.equal(report.contentCache.trackedBytes, a.size + 1);
  assert.equal(report.contentCache.residentMetadataBytes, a.size + b.size);
  assert.equal(report.contentCache.trackedBytesMatchResidentMetadata, false,
    "diagnostics should expose, not hide, cache-accounting drift");
});

test("vfs_storage_diagnostics is registered as a read-only Logic tool", t => {
  snapshotVfs(t);
  const content = "tool-visible diagnostic source";
  VFS.files = new Map([[
    "/memory/long_term.txt",
    metadata("/memory/long_term.txt", content)
  ]]);
  VFS._totalSize = content.length;
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;

  const handlers = new Map();
  const declarations = new Map();
  registerLogicTools({
    _nat(name, handler, description, argsDef) {
      handlers.set(name, handler);
      declarations.set(name, { description, argsDef });
    }
  });

  const handler = handlers.get("vfs_storage_diagnostics");
  assert.equal(typeof handler, "function");
  assert.equal(declarations.get("vfs_storage_diagnostics").argsDef[0].name, "recentWindowMs");
  assert.equal(declarations.get("vfs_storage_diagnostics").argsDef[0].type, "number");
  const encoded = handler();
  assert.equal(typeof encoded, "string");
  const report = JSON.parse(encoded);
  assert.equal(report.recentMutations.windowMs, 60 * 60 * 1000);
  const oneMinuteReport = JSON.parse(handler("60000"));
  assert.equal(oneMinuteReport.recentMutations.windowMs, 60_000);
  assert.equal(report.fileCount, 1);
  assert.equal(report.classes[0].storageClass, "long_term_journal");
  assert.equal(report.recentMutations.sampledEventCount, 0);
  assert.equal(report.recentMutations.pathCount, 0);
  assert.equal(report.recentMutations.omittedPathCount, 0);
  assert.deepEqual(report.recentMutations.byPath, []);
  assert.equal(report.artifactDirectory.fileCount, 0);
  assert.equal(report.artifactDirectory.accountedSize, 0);
  assert.deepEqual(report.artifactDirectory.largestFiles, []);
  assert.equal(report.artifactDirectory.byKind.length, 5);
  assert.ok(report.contentCache);
  assert.ok(report.storageGrowthProjection);
  assert.equal(report.storageGrowthProjection.model, "linear-vfs-mutation-rate-scenarios");
  assert.equal(report.storageGrowthProjection.aggregate.status, "NO_SUCCESSFUL_MUTATION_SAMPLE");
  assert.ok(report.historicalRecallCache);
  assert.equal(report.historicalRecallCache.maxFiles, 640);
  assert.equal(report.historicalRecallCache.maxChunks, 32_768);
  assert.equal(report.historicalRecallCache.maxBytes, 16 * 1024 * 1024);
});

test("mutation history ring retains only the newest 512 events", t => {
  snapshotVfs(t);
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;
  for (let index = 0; index < 600; index++) {
    VFS._recordMutation(
      "append",
      "/memory/long_term.txt",
      index,
      index + 1,
      true,
    );
  }
  assert.equal(VFS._mutationTelemetry.length, 512);
  assert.equal(VFS._mutationTelemetry[0].sequence, 89);
  assert.equal(VFS._mutationTelemetry.at(-1).sequence, 600);

  const report = VFS.getStorageDiagnostics();
  assert.equal(report.recentMutations.ringCapacity, 512);
  assert.equal(report.recentMutations.ringEntryCount, 512);
  assert.equal(report.recentMutations.sampledEventCount, 512);
  assert.equal(report.recentMutations.byClass[0].storageClass, "long_term_journal");
  assert.equal(report.recentMutations.byClass[0].eventCount, 512);
});

test("storage diagnostics expose accounting mismatch instead of hiding stale totals", t => {
  snapshotVfs(t);
  VFS.files = new Map([
    ["/memory/long_term.txt", metadata("/memory/long_term.txt", "123456")]
  ]);
  VFS._totalSize = 5;

  const report = VFS.getStorageDiagnostics();

  assert.equal(report.capacity.accountedSize, 5);
  assert.equal(report.capacity.metadataSizeTotal, 6);
  assert.equal(report.capacity.metadataSizeMatchesTrackedSize, false);
  assert.equal(report.capacity.remainingSize, report.capacity.maxSize - 5);
});

test("durable epistemic artifact paths have their own storage class in reports and mutation telemetry", t => {
  snapshotVfs(t);
  const index = metadata("/artifacts/index.json", "[]", 120);
  const recordContent = JSON.stringify({ id: "sample", evidenceValidated: true });
  const record = metadata("/artifacts/epistemic_brief_sample.json", recordContent, 130);
  const lookalike = metadata("/artifacts-neighbor/epistemic_brief_neighbor.json", "external", 140);
  VFS.files = new Map([
    [index.path, index],
    [record.path, record],
    [lookalike.path, lookalike]
  ]);
  VFS._totalSize = index.size + record.size + lookalike.size;
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;

  VFS._recordMutation("write", index.path, 0, index.size, true);
  VFS._recordMutation("write", record.path, 0, record.size, true);
  VFS._recordMutation("write", lookalike.path, 0, lookalike.size, true);

  const filesBefore = VFS.files;
  const telemetryBefore = VFS._mutationTelemetry;
  const totalBefore = VFS._totalSize;
  const report = VFS.getStorageDiagnostics();
  const groups = new Map(report.classes.map(group => [group.storageClass, group]));
  const artifactClass = groups.get("durable_epistemic_artifact");

  assert.ok(artifactClass, "the /artifacts/ directory must not fall through to user_or_unclassified");
  assert.equal(artifactClass.fileCount, 2, "index and verified JSON records share the durable artifact class");
  assert.equal(artifactClass.accountedSize, index.size + record.size);
  assert.equal(artifactClass.oldestModified, 120);
  assert.equal(artifactClass.newestModified, 130);

  const unclassified = groups.get("user_or_unclassified");
  assert.equal(unclassified.fileCount, 1, "prefix lookalikes outside /artifacts/ remain separately unclassified");

  const mutationGroups = new Map(report.recentMutations.byClass.map(group => [group.storageClass, group]));
  assert.equal(mutationGroups.get("durable_epistemic_artifact").eventCount, 2);
  assert.equal(mutationGroups.get("durable_epistemic_artifact").succeeded, 2);
  assert.equal(mutationGroups.get("user_or_unclassified").eventCount, 1);

  assert.equal(VFS.files, filesBefore, "the diagnostic must preserve the metadata map identity");
  assert.equal(VFS._mutationTelemetry, telemetryBefore, "the diagnostic must not add its own mutation event");
  assert.equal(VFS._totalSize, totalBefore, "the diagnostic must not change VFS accounting");
});


test("empty VFS storage diagnostics remain read-only and do not invent growth rates", t => {
  snapshotVfs(t);
  VFS.files = new Map();
  VFS._totalSize = 0;
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;
  VFS._cacheQueue = [];
  VFS._cacheSize = 0;

  const filesBefore = VFS.files;
  const telemetryBefore = VFS._mutationTelemetry;
  const report = VFS.getStorageDiagnostics();
  const projection = projectVfsStorageGrowth(report);

  assert.equal(report.fileCount, 0);
  assert.deepEqual(report.classes, []);
  assert.equal(report.capacity.accountedSize, 0);
  assert.equal(report.capacity.metadataSizeTotal, 0);
  assert.equal(report.capacity.metadataSizeMatchesTrackedSize, true);
  assert.equal(report.recentMutations.sampledEventCount, 0);
  assert.equal(projection.aggregate.status, "NO_SUCCESSFUL_MUTATION_SAMPLE");
  assert.equal(projection.aggregate.projections, null);
  assert.equal(VFS.files, filesBefore);
  assert.equal(VFS._mutationTelemetry, telemetryBefore);
  assert.equal(VFS._totalSize, 0);
});

test("near-cap VFS diagnostics report remaining capacity without mutation or fabricated forecast", t => {
  snapshotVfs(t);
  const maxBytes = VFS.getStorageDiagnostics().capacity.maxSize;
  const file = metadata("/memory/long_term.txt", "");
  file.content = null;
  file.size = maxBytes - 1;
  VFS.files = new Map([[file.path, file]]);
  VFS._totalSize = maxBytes - 1;
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;
  VFS._cacheQueue = [];
  VFS._cacheSize = 0;

  const filesBefore = VFS.files;
  const telemetryBefore = VFS._mutationTelemetry;
  const report = VFS.getStorageDiagnostics();
  const projection = projectVfsStorageGrowth(report);

  assert.equal(report.capacity.accountedSize, maxBytes - 1);
  assert.equal(report.capacity.metadataSizeTotal, maxBytes - 1);
  assert.equal(report.capacity.remainingSize, 1);
  assert.ok(report.capacity.utilization > 0.999999);
  assert.equal(report.capacity.metadataSizeMatchesTrackedSize, true);
  assert.equal(projection.capacity.remainingCapacityBytes, 1);
  assert.equal(projection.capacity.hardBoundAvailable, true);
  assert.equal(projection.aggregate.projections, null);
  assert.equal(VFS.files, filesBefore);
  assert.equal(VFS._mutationTelemetry, telemetryBefore);
  assert.equal(VFS._totalSize, maxBytes - 1);
});


test("complete mutation samples use the full requested window as the rate denominator", t => {
  snapshotVfs(t);
  const now = Date.now();
  VFS._mutationTelemetry = [{
    sequence: 1,
    at: now - 10_000,
    operation: "append",
    path: "/memory/long_term.txt",
    storageClass: "long_term_journal",
    oldSize: 0,
    newSize: 100,
    deltaSize: 100,
    success: true,
  }];
  VFS._mutationSequence = 1;

  const report = VFS.getStorageDiagnostics({ recentWindowMs: 60_000 });
  assert.equal(report.recentMutations.sampledEventCount, 1);
  assert.equal(report.recentMutations.observedWindowMs, 60_000);
  assert.equal(report.recentMutations.ringSaturated, false);
  assert.equal(report.recentMutations.ringMayBeTruncated, false);
});

test("globally saturated mutation ring can still retain a complete one-minute window", t => {
  snapshotVfs(t);
  const now = Date.now();
  VFS._mutationTelemetry = Array.from({ length: 512 }, (_, index) => ({
    sequence: index + 1,
    at: index < 511 ? now - 120_000 : now - 5_000,
    operation: "append",
    path: "/memory/long_term.txt",
    storageClass: "long_term_journal",
    oldSize: index,
    newSize: index + 1,
    deltaSize: 1,
    success: true,
  }));
  VFS._mutationSequence = 512;

  const report = VFS.getStorageDiagnostics({ recentWindowMs: 60_000 });
  assert.equal(report.recentMutations.ringEntryCount, 512);
  assert.equal(report.recentMutations.ringSaturated, true);
  assert.equal(report.recentMutations.sampledEventCount, 1);
  assert.equal(report.recentMutations.ringMayBeTruncated, false);
  assert.equal(report.recentMutations.observedWindowMs, 60_000);
});

test("a full ring inside the requested window is explicitly marked truncated", t => {
  snapshotVfs(t);
  const now = Date.now();
  VFS._mutationTelemetry = Array.from({ length: 512 }, (_, index) => ({
    sequence: index + 1,
    at: now - 59_000 + index * 50,
    operation: "append",
    path: "/memory/long_term.txt",
    storageClass: "long_term_journal",
    oldSize: index,
    newSize: index + 1,
    deltaSize: 1,
    success: true,
  }));
  VFS._mutationSequence = 512;

  const report = VFS.getStorageDiagnostics({ recentWindowMs: 60_000 });
  assert.equal(report.recentMutations.ringSaturated, true);
  assert.equal(report.recentMutations.sampledEventCount, 512);
  assert.equal(report.recentMutations.ringMayBeTruncated, true);
  assert.ok(report.recentMutations.observedWindowMs < 60_000);
  assert.ok(report.recentMutations.observedWindowMs > 0);
});


test("artifact directory inventory reports real path-pattern counts and bytes without reading contents", t => {
  snapshotVfs(t);
  const files = [
    metadata("/artifacts/index.json", "[]", 100),
    metadata("/artifacts/epistemic_brief_fact-1.json", '{"id":"fact-1"}', 120),
    metadata("/artifacts/epistemic_brief_fact-2.md", "legacy markdown", 130),
    metadata("/artifacts/thought_42.txt", "legacy thought", 90),
    metadata("/artifacts/other-note.txt", "other", 110),
    metadata("/artifacts-neighbor/thought_43.txt", "not in directory", 140),
  ];
  VFS.files = new Map(files.map(file => [file.path, file]));
  VFS._totalSize = files.reduce((sum, file) => sum + file.size, 0);
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;

  let contentReads = 0;
  let contentMutations = 0;
  VFS.read = async () => { contentReads++; throw new Error("artifact inventory must not read file contents"); };
  VFS.write = async () => { contentMutations++; throw new Error("artifact inventory must not write"); };
  VFS.append = async () => { contentMutations++; throw new Error("artifact inventory must not append"); };
  VFS.delete = async () => { contentMutations++; throw new Error("artifact inventory must not delete"); };
  VFS.save = async () => { contentMutations++; throw new Error("artifact inventory must not save"); };
  VFS.commitPathsToIndexedDB = async () => { contentMutations++; throw new Error("artifact inventory must not commit"); };

  const beforeFiles = VFS.files;
  const beforeSize = VFS._totalSize;
  const report = VFS.getStorageDiagnostics({ topFiles: 3 });
  const inventory = report.artifactDirectory;
  assert.ok(inventory, "diagnostics expose a dedicated /artifacts/ directory inventory");
  assert.equal(inventory.classificationBasis,
    "path and filename patterns only; file contents are not inspected");

  const expectedFiles = files.filter(file => file.path.startsWith("/artifacts/"));
  assert.equal(inventory.fileCount, expectedFiles.length);
  assert.equal(inventory.accountedSize, expectedFiles.reduce((sum, file) => sum + file.size, 0));
  assert.equal(inventory.byKind.reduce((sum, group) => sum + group.fileCount, 0), inventory.fileCount);
  assert.equal(inventory.byKind.reduce((sum, group) => sum + group.accountedSize, 0), inventory.accountedSize);
  assert.equal(JSON.stringify(report).includes("legacy thought"), false,
    "the metadata report must not expose artifact contents");
  assert.equal(JSON.stringify(report).includes("not in directory"), false,
    "prefix-lookalike files and their contents must be excluded from the artifact inventory");
  assert.equal(inventory.oldestFile.path, "/artifacts/thought_42.txt");
  assert.equal(inventory.oldestFile.modified, 90);
  assert.equal(inventory.newestFile.path, "/artifacts/epistemic_brief_fact-2.md");
  assert.equal(inventory.newestFile.modified, 130);

  const kinds = new Map(inventory.byKind.map(group => [group.kind, group]));
  assert.equal(kinds.get("index_json").fileCount, 1);
  assert.equal(kinds.get("epistemic_brief_json").fileCount, 1);
  assert.equal(kinds.get("epistemic_brief_markdown").fileCount, 1);
  assert.equal(kinds.get("thought_text").fileCount, 1);
  assert.equal(kinds.get("other").fileCount, 1);
  assert.equal(kinds.get("thought_text").accountedSize, "legacy thought".length);
  assert.equal(inventory.largestFiles.length, 3);
  assert.ok(inventory.largestFiles.every(file => file.path.startsWith("/artifacts/")));
  assert.ok(inventory.largestFiles[0].accountedSize >= inventory.largestFiles[1].accountedSize);
  assert.equal(contentReads, 0);
  assert.equal(contentMutations, 0);
  assert.equal(VFS.files, beforeFiles);
  assert.equal(VFS._totalSize, beforeSize);
});

test("recent mutation diagnostics attribute successful and rejected growth to exact VFS paths", t => {
  snapshotVfs(t);
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;

  VFS._recordMutation("write", "/artifacts/thought_1.txt", 0, 12, true);
  VFS._recordMutation("append", "/artifacts/thought_1.txt", 12, 15, true);
  VFS._recordMutation("delete", "/artifacts/thought_1.txt", 15, 0, true);
  VFS._recordMutation("write", "/artifacts/thought_2.txt", 0, 7, true);
  VFS._recordMutation("write", "/artifacts-neighbor/thought_3.txt", 0, 99, true);
  VFS._recordMutation("write", "/artifacts/thought_4.txt", 0, 100, false);

  const beforeHistory = VFS._mutationTelemetry;
  const report = VFS.getStorageDiagnostics({ recentWindowMs: 60_000 });
  const groups = new Map(report.recentMutations.byPath.map(group => [group.path, group]));

  assert.equal(report.recentMutations.pathCount, 4);
  assert.equal(report.recentMutations.omittedPathCount, 0);
  const first = groups.get("/artifacts/thought_1.txt");
  assert.equal(first.eventCount, 3);
  assert.equal(first.succeeded, 3);
  assert.equal(first.positiveDeltaSize, 15);
  assert.equal(first.negativeDeltaSize, 15);
  assert.equal(first.netDeltaSize, 0);
  assert.equal(first.operations.write, 1);
  assert.equal(first.operations.append, 1);
  assert.equal(first.operations.delete, 1);

  const rejected = groups.get("/artifacts/thought_4.txt");
  assert.equal(rejected.eventCount, 1);
  assert.equal(rejected.succeeded, 0);
  assert.equal(rejected.rejectedOrStale, 1);
  assert.equal(rejected.positiveDeltaSize, 0,
    "rejected attempted bytes must never be reported as actual path growth");
  assert.equal(rejected.netDeltaSize, 0);
  assert.ok(groups.has("/artifacts-neighbor/thought_3.txt"),
    "path attribution preserves the exact path while directory inventory uses a strict prefix");
  assert.equal(VFS._mutationTelemetry, beforeHistory,
    "path diagnostics must not add mutation events");
});

test("path-level mutation report is bounded while retaining an exact omitted-path count", t => {
  snapshotVfs(t);
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;
  for (let index = 0; index < 40; index++) {
    VFS._recordMutation("write", "/artifacts/thought_" + index + ".txt", 0, index + 1, true);
  }

  const report = VFS.getStorageDiagnostics({ topFiles: 5, recentWindowMs: 60_000 });
  assert.equal(report.recentMutations.pathCount, 40);
  assert.equal(report.recentMutations.byPath.length, 5);
  assert.equal(report.recentMutations.omittedPathCount, 35);
  assert.ok(report.recentMutations.byPath[0].eventCount >=
    report.recentMutations.byPath[report.recentMutations.byPath.length - 1].eventCount);
});
