import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as ProvenanceBaseline from "../src/cognition/ProvenanceGate.js";
import * as ThoughtChainBaseline from "../src/engine/ThoughtChainQACandidate.js";
import * as ActionOutcomeBaseline from "../src/cognition/ActionOutcomeContract.js";
import * as UserTaskBaseline from "../src/cognition/UserTaskLedger.js";
import * as FeedDedupeBaseline from "../src/ui/FeedDedupeTracker.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function applyIsolatedMutation({ sourcePath, find, replace, guard, baseline }) {
  const absoluteSourcePath = path.join(ROOT, sourcePath);
  const original = await readFile(absoluteSourcePath, "utf8");
  const originalHash = sha256(original);
  const matches = original.split(find).length - 1;

  assert.equal(matches, 1, "mutation anchor must match exactly once: " + sourcePath);
  const mutantSource = original.replace(find, replace);
  assert.notEqual(sha256(mutantSource), originalHash, "mutation must change source bytes");

  const directory = await mkdtemp(path.join(tmpdir(), "logic-octopus-cognitive-mutant-"));
  const modulePath = path.join(directory, "mutant.mjs");

  try {
    await writeFile(modulePath, mutantSource, "utf8");
    const mutant = await import(pathToFileURL(modulePath).href);

    // First prove that the same contract accepts the pristine production module.
    assert.doesNotThrow(() => guard(baseline), "pristine implementation must satisfy its guard");

    // A killed mutant is one for which the same independent contract assertion fails.
    assert.throws(
      () => guard(mutant),
      error => error?.code === "ERR_ASSERTION",
      "the existing contract must detect the deliberate regression",
    );

    const after = await readFile(absoluteSourcePath, "utf8");
    assert.equal(
      sha256(after),
      originalHash,
      "mutation must not modify the tracked production source",
    );

    return {
      sourcePath,
      originalSha256: originalHash,
      mutantSha256: sha256(mutantSource),
      status: "KILLED",
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function structuredNarrativeCandidate() {
  return [{
    structuredProposition: {
      schema: "structured-svo/v1",
      subject: "the engine",
      predicate: "reduces",
      object: "entropy",
      assertion: "Internally supported hypothesis: The engine reduces entropy.",
      polarity: "positive",
      provenance: {
        kind: "structured-memory-claim",
        id: "mutation-fixture-001",
      },
    },
  }];
}

function taskLedgerHarness() {
  const authority = Object.freeze(Object.create(null));
  const manager = { goals: [] };
  const ledger = new UserTaskBaseline.UserTaskLedger(authority);
  assert.equal(ledger.registerGoalManager(authority, manager), true);
  return { authority, manager, ledger };
}

test("cognitive mutation 1: provenance bypass is detected", async () => {
  const report = await applyIsolatedMutation({
    sourcePath: "src/cognition/ProvenanceGate.js",
    find: "return WORLD_FACT_SOURCE_TOOLS.has(tool) && !TELEMETRY_TOOLS.has(tool);",
    replace: "return true;",
    baseline: ProvenanceBaseline,
    guard(module) {
      assert.equal(module.canIngestWorldFactsFromTool("web_search"), true);
      assert.equal(module.canIngestWorldFactsFromTool("fs_read"), false);
      assert.equal(
        module.canIngestWorldFactsFromTool("web_search", { telemetryOnly: true }),
        false,
      );
    },
  });
  assert.equal(report.status, "KILLED");
});

test("cognitive mutation 2: narrative thought-chain QA admission is detected", async () => {
  const report = await applyIsolatedMutation({
    sourcePath: "src/engine/ThoughtChainQACandidate.js",
    find: "!isNarrativeSummary(assertion);",
    replace: "true;",
    baseline: ThoughtChainBaseline,
    guard(module) {
      const result = module.selectStructuredThoughtChainQACandidate(
        structuredNarrativeCandidate(),
        "An intentionally different summary avoids the exact-string duplicate guard.",
      );
      assert.equal(result.candidate, null);
      assert.equal(result.reason, "INVALID_STRUCTURED_SVO_PROPOSITION");
    },
  });
  assert.equal(report.status, "KILLED");
});

test("cognitive mutation 3: forged user-task ingress authority is detected", async () => {
  const report = await applyIsolatedMutation({
    sourcePath: "src/cognition/UserTaskLedger.js",
    find: "issueTicket(authority, activeGoals = undefined) {\n    if (authority !== this.#ingressAuthority ||",
    replace: "issueTicket(authority, activeGoals = undefined) {\n    if (false ||",
    baseline: UserTaskBaseline,
    guard(module) {
      const authority = Object.freeze(Object.create(null));
      const manager = { goals: [] };
      const ledger = new module.UserTaskLedger(authority);
      assert.equal(ledger.registerGoalManager(authority, manager), true);

      const forgedAuthority = Object.freeze(Object.create(null));
      assert.equal(ledger.issueTicket(forgedAuthority, manager.goals), null);
    },
  });
  assert.equal(report.status, "KILLED");
});

test("cognitive mutation 4: timeout misclassification is detected", async () => {
  const report = await applyIsolatedMutation({
    sourcePath: "src/cognition/ActionOutcomeContract.js",
    find: "if (timedOut === true)",
    replace: "if (false && timedOut === true)",
    baseline: ActionOutcomeBaseline,
    guard(module) {
      const result = module.classifyToolExecution({
        response: { success: true, result: "completed" },
        timedOut: true,
      });
      assert.equal(result.executionDisposition, "TIMED_OUT");
      assert.equal(result.invocationReturned, false);
      assert.equal(result.goalProgressStatus, "UNASSESSED");
      assert.equal(result.factualTruthStatus, "UNASSESSED");
    },
  });
  assert.equal(report.status, "KILLED");
});

test("cognitive mutation 5: feed deduplication bypass is detected", async () => {
  const report = await applyIsolatedMutation({
    sourcePath: "src/ui/FeedDedupeTracker.js",
    find: "if (existing && timestamp - existing.firstAt < this.windowMs) {",
    replace: "if (false && existing && timestamp - existing.firstAt < this.windowMs) {",
    baseline: FeedDedupeBaseline,
    guard(module) {
      const tracker = new module.FeedDedupeTracker({ windowMs: 15_000, maxEntries: 8 });
      const first = tracker.process("GOAL", "Complete the trusted user task", 100);
      const duplicate = tracker.process("GOAL", "Complete the trusted user task", 200);
      assert.equal(first.emit, true);
      assert.equal(duplicate.emit, false);
      assert.equal(tracker.getMetrics().coalescedEvents, 1);
    },
  });
  assert.equal(report.status, "KILLED");
});
