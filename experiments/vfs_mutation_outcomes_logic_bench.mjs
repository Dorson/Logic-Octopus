#!/usr/bin/env node
/**
 * Deterministic contract benchmark for VFS mutation result propagation.
 * Synthetic boolean results model VFS quota acceptance/rejection; Chromium
 * exercises the actual ToolForge and MemoryCondenser paths.
 */
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { requireVfsMutationSucceeded } from "../src/tools/VfsMutationContract.js";

const ROOT = process.cwd();
const checks = [];
const failures = [];

function check(name, fn) {
  try {
    fn();
    checks.push(name);
  } catch (error) {
    failures.push({ name, message: error?.stack || error?.message || String(error) });
  }
}

check("VFS write true is accepted", () => {
  assert.equal(requireVfsMutationSucceeded(true, "write", "/tmp/file.txt"), true);
});
check("VFS append true is accepted", () => {
  assert.equal(requireVfsMutationSucceeded(true, "append", "/memory/log.txt"), true);
});

for (const operation of ["write", "append"]) {
  for (const result of [false, undefined, null, 0, "true", {}]) {
    check("VFS " + operation + " rejects non-true result " + String(result), () => {
      assert.throws(
        () => requireVfsMutationSucceeded(result, operation, "/tmp/rejected.txt"),
        error => error?.code === "VFS_MUTATION_REJECTED" &&
          error?.operation === operation &&
          error?.path === "/tmp/rejected.txt"
      );
    });
  }
}

check("unsupported mutation kinds are rejected", () => {
  assert.throws(() => requireVfsMutationSucceeded(true, "delete", "/tmp/file.txt"), /Unsupported/);
});
check("error path is bounded before being propagated to logs", () => {
  const longPath = "/" + "x".repeat(500);
  assert.throws(
    () => requireVfsMutationSucceeded(false, "write", longPath),
    error => error?.code === "VFS_MUTATION_REJECTED" && error.path.length === 256
  );
});

const [fsTools, condenser, helper, vfs, logicTools] = await Promise.all([
  readFile(path.join(ROOT, "src/tools/FSTools.js"), "utf8"),
  readFile(path.join(ROOT, "src/cognition/MemoryCondenser.js"), "utf8"),
  readFile(path.join(ROOT, "src/tools/VfsMutationContract.js"), "utf8"),
  readFile(path.join(ROOT, "src/vfs.js"), "utf8"),
  readFile(path.join(ROOT, "src/tools/LogicTools.js"), "utf8")
]);

check("filesystem write tool checks the VFS write result before success output", () => {
  const guard = fsTools.indexOf('requireVfsMutationSucceeded(\n        await VFS.write(path, content');
  const success = fsTools.indexOf("Successfully wrote", guard);
  assert.ok(guard >= 0 && success > guard);
});
check("filesystem append tool checks the VFS append result before success output", () => {
  const guard = fsTools.indexOf('requireVfsMutationSucceeded(\n        await VFS.append(path, content + "\\n"');
  const success = fsTools.indexOf("Successfully appended", guard);
  assert.ok(guard >= 0 && success > guard);
});
check("memory record checks append and lets mutation errors reach ToolForge", () => {
  assert.ok(fsTools.includes('requireVfsMutationSucceeded(\n          await VFS.append(path, entry'));
  assert.ok(!fsTools.includes("Fault: Memory record failed:"),
    "memory_record must not stringify and swallow the thrown mutation error");
});
check("weekly condensation verifies the durable summary before atomic source retirement", () => {
  const write = condenser.indexOf("await VFS.write(weekPath, nextWeekly)");
  const strictCommit = condenser.indexOf("await VFS.commitPathsToIndexedDB([weekPath])", write);
  const retirement = condenser.indexOf("await VFS.deleteManyIfUnchanged(", strictCommit);
  assert.ok(write >= 0 && strictCommit > write && retirement > strictCommit,
    "daily sources may only be retired after a strict IndexedDB commit/read-back acknowledgement");
  assert.ok(condenser.includes("sourceDeltaForWeeklyArchive"),
    "retry must identify already archived source versions and appended tails");
});
check("scratchpad compaction verifies the source, long-term copy and replacement before success", () => {
  const compactStart = condenser.indexOf("async compactScratchpad()");
  const markerDelta = condenser.indexOf("sourceDeltaForScratchpad(", compactStart);
  const originalCommit = condenser.indexOf("await durableCommit(path)", markerDelta);
  const append = condenser.indexOf('await VFS.append(longTermPath, entry)', originalCommit);
  const longTermCommit = condenser.indexOf("await durableCommit(longTermPath)", append);
  const conditionalReplace = condenser.indexOf("await VFS.writeIfUnchanged(", longTermCommit);
  const replacementCommit = condenser.indexOf("await durableCommit(path)", conditionalReplace);
  const success = condenser.indexOf("Compacted scratchpad. Long-term summary", replacementCommit);
  assert.ok(compactStart >= 0 && markerDelta > compactStart &&
    originalCommit > markerDelta && append > originalCommit &&
    longTermCommit > append && conditionalReplace > longTermCommit &&
    replacementCommit > conditionalReplace && success > replacementCommit,
    "scratchpad replacement requires verified source and long-term commits");
  assert.ok(condenser.includes("[ACTIVE CONTEXT BACKUP]"),
    "the complete source snapshot must remain recoverable after ambiguous replacement commits");
  assert.ok(condenser.includes("VFS.writeIfUnchanged("),
    "a concurrent scratchpad update must prevent stale conditional replacement");
  assert.ok(condenser.includes("The original scratchpad was restored and durably verified"),
    "failed replacement commits must attempt an exact-snapshot durable rollback");
});
check("VFS storage diagnostics only reads metadata and has an explicit bounded report", () => {
  const start = vfs.indexOf("getStorageDiagnostics(");
  const end = vfs.indexOf("_detectType(", start);
  const reportMethod = start >= 0 && end > start ? vfs.slice(start, end) : "";
  assert.ok(reportMethod.length > 0, "read-only diagnostic method must exist");
  assert.doesNotMatch(reportMethod, /\b(?:this\.)?(?:read|write|append|delete|commitPathsToIndexedDB)\s*\(/,
    "diagnostics must not read file content or invoke mutating VFS methods");
  assert.ok(vfs.includes("const VFS_MUTATION_HISTORY_LIMIT = 512"));
  assert.ok(vfs.includes("this._mutationTelemetry.splice(0, this._mutationTelemetry.length - VFS_MUTATION_HISTORY_LIMIT)"),
    "mutation telemetry must retain a fixed maximum number of events");
  assert.ok(vfs.includes("trackedBytesMatchResidentMetadata"),
    "diagnostics must report tracked versus metadata-derived VFS content-cache bytes");
  assert.ok(vfs.includes("dailyLogWeeks"),
    "diagnostics must show daily archive backlog grouped by condensation week");
  assert.ok(vfs.includes("this._recordMutation(\"write\"") &&
    vfs.includes("this._recordMutation(\"append\"") &&
    vfs.includes("this._recordMutation(\"conditional_replace\"") &&
    vfs.includes("this._recordMutation(\"conditional_delete\"") &&
    vfs.includes("this._recordMutation(\"delete\""),
    "all persistent VFS mutation paths must feed the bounded sample");
});
check("storage diagnostic tool is exposed through LogicTools", () => {
  assert.ok(logicTools.includes('"vfs_storage_diagnostics"'));
  const start = logicTools.indexOf('"vfs_storage_diagnostics"');
  const end = logicTools.indexOf('"fuzzy_logic_verifier"', start);
  const registration = logicTools.slice(start, end);
  assert.ok(registration.includes("VFS.getStorageDiagnostics()"));
  assert.ok(registration.includes("memoryRecallIndex.getStats()"),
    "the report includes bounded historical recall cache occupancy");
  assert.ok(registration.includes("JSON.stringify"));
});
check("mutation helper is strict and reports a stable failure code", () => {
  assert.ok(helper.includes("if (result !== true)"));
  assert.ok(helper.includes('error.code = "VFS_MUTATION_REJECTED"'));
});

const gitBlobSha = bytes => createHash("sha1")
  .update(Buffer.from("blob " + bytes.length + "\0"))
  .update(bytes)
  .digest("hex");
const [fsBytes, condenserBytes] = await Promise.all([
  readFile(path.join(ROOT, "src/tools/FSTools.js")),
  readFile(path.join(ROOT, "src/cognition/MemoryCondenser.js"))
]);
const report = {
  status: failures.length === 0 ? "PASS" : "FAIL",
  testType: "deterministic VFS mutation contract and source-order regression; no browser runtime",
  checksPassed: checks.length,
  failures,
  checks,
  generatedNonSuccessResultsPerOperation: 6,
  operationSuccessRequiresLiteralTrue: true,
  weeklySourceDeletionRequiresCommittedSummary: true,
  scratchpadReplacementRequiresCommittedLongTermAppend: true,
  limitations: [
    "Synthetic false results exercise the quota-rejection contract; real storage quota behavior is exercised by the VFS implementation, not allocated to the browser test.",
    "This benchmark validates result propagation and destructive-operation ordering, not IndexedDB crash recovery or durable commit semantics."
  ],
  helperGitBlobSha: gitBlobSha(Buffer.from(helper)),
  filesystemToolsGitBlobSha: gitBlobSha(fsBytes),
  memoryCondenserGitBlobSha: gitBlobSha(condenserBytes)
};
const reportPath = path.join(ROOT, "artifacts/vfs-mutation-outcomes/vfs-mutation-outcomes-logic.json");
await mkdir(path.dirname(reportPath), { recursive: true });
await writeFile(reportPath, JSON.stringify({ ...report, generatedAt: new Date().toISOString(), reportPath }, null, 2) + "\n");
console.log(JSON.stringify({ ...report, reportPath }, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
