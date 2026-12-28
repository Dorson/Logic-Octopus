import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { LivingMemoirManager } from "../src/cognition/LivingMemoirManager.js";
import { VFS } from "../src/vfs.js";

function createEmptyMemoirData(now = "2026-01-01T00:00:00.000Z") {
  return {
    title: "The Living Memoir Book: Autonomous Epistemic Evolution",
    description: "A self-curated, non-bloating living chronicle of verified insights, world models, and moral wisdom.",
    created: now,
    lastUpdated: now,
    totalRevisions: 0,
    chapters: Object.fromEntries(
      Object.entries(LivingMemoirManager.CHAPTER_DEFS).map(([key, definition]) => [
        key,
        {
          key,
          title: definition.title,
          description: definition.description,
          lastRevised: now,
          revisionCount: 0,
          entries: [],
        },
      ]),
    ),
  };
}

test("session reflection copies semantic graph belief into memoir confidence without an evidence receipt", async () => {
  const savedFiles = new Map();
  const originalRead = VFS.read;
  const originalWrite = VFS.write;
  const originalCommit = VFS.commitPathsToIndexedDB;

  // Isolate persistence in memory. The production memoir algorithm itself runs unchanged.
  VFS.read = async path => savedFiles.get(path) ?? null;
  VFS.write = async (path, content) => {
    savedFiles.set(path, String(content));
    return true;
  };
  VFS.commitPathsToIndexedDB = async paths => ({
    status: "COMMITTED",
    storage: "INDEXEDDB",
    count: paths.length,
    paths: [...paths],
  });

  try {
    const node = {
      id: "graph-node-four",
      lbl: "four",
      // This is the mutable graph belief scalar, not an evidence-validation receipt.
      blf: 1,
      act: 1,
      oIds: [],
      flags: 0,
      evidenceValidated: false,
      evidenceValidation: null,
      verificationStatus: "UNVERIFIED_INTERNAL",
    };
    const graph = {
      nodes: new Map([[node.id, node]]),
      activeNodeSet: new Set([node.id]),
    };
    const generatedSemanticAssociation =
      "Four shares a synonymous octet cluster with a tetrad.";
    const agent = {
      graph,
      generateSentence(nodeId, maxLen) {
        assert.equal(nodeId, node.id);
        assert.equal(maxLen, 8);
        return generatedSemanticAssociation;
      },
    };
    const manager = new LivingMemoirManager(agent);
    manager.data = createEmptyMemoirData();

    const result = await manager.synthesizeSessionReflection({
      trigger: "MEMOIR_CONFIDENCE_PROVENANCE_TEST",
    });

    assert.equal(result.synthesizedCount, 1);
    const savedJson = savedFiles.get(LivingMemoirManager.VFS_JSON_PATH);
    const savedMarkdown = savedFiles.get(LivingMemoirManager.VFS_MD_PATH);
    assert.equal(typeof savedJson, "string", "canonical memoir JSON should be persisted");
    assert.equal(typeof savedMarkdown, "string", "human-readable memoir should be persisted");

    const persisted = JSON.parse(savedJson);
    const entry = persisted.chapters.FOUNDATIONS.entries.find(item => item.concept === "four");
    assert.ok(entry, "the high-salience graph node should be included in the memoir");

    // Characterize the current contract: graph BLF is copied directly as displayed confidence.
    assert.equal(entry.confidence, node.blf);
    assert.equal(entry.confidence, 1);
    assert.equal(entry.statement.length > 10, true);

    // The memoir entry drops the source node's epistemic status and evidence fields.
    assert.equal(Object.hasOwn(entry, "status"), false);
    assert.equal(Object.hasOwn(entry, "verificationStatus"), false);
    assert.equal(Object.hasOwn(entry, "evidenceValidated"), false);
    assert.equal(Object.hasOwn(entry, "evidenceValidation"), false);

    // The current book language presents the entry in an axiom/verified-insight context.
    assert.match(persisted.description, /verified insights/i);
    assert.match(savedMarkdown, /living axioms/i);
    assert.match(savedMarkdown, /\(Confidence: 100%, Rev 1\)/);
  } finally {
    VFS.read = originalRead;
    VFS.write = originalWrite;
    VFS.commitPathsToIndexedDB = originalCommit;
  }
});

test("GraphManager's repeated-label reinforcement can saturate the scalar consumed by memoir confidence", async () => {
  const graphSource = await readFile(
    new URL("../src/memory/GraphManager.js", import.meta.url),
    "utf8",
  );

  assert.match(graphSource, /add\(lbl,\s*blf\s*=\s*0\.5/);
  assert.match(graphSource, /n\.blf\s*=\s*Math\.min\(1,\s*n\.blf\s*\+\s*0\.08\)/);

  let repeatedOccurrenceBelief = 0.5;
  for (let occurrence = 0; occurrence < 7; occurrence++) {
    repeatedOccurrenceBelief = Math.min(1, repeatedOccurrenceBelief + 0.08);
  }
  assert.equal(repeatedOccurrenceBelief, 1);
});


test("BELIEF_UPDATED from graph propagation can mark a memoir entry VERIFIED without an evidence receipt", async () => {
  const agent = {
    graph: {
      nodes: new Map([[
        "graph-node-heat",
        {
          id: "graph-node-heat",
          lbl: "heat",
          blf: 0.9,
          evidenceValidated: false,
          evidenceValidation: null,
          verificationStatus: "UNVERIFIED_INTERNAL",
        },
      ]]),
    },
  };
  const manager = new LivingMemoirManager(agent);
  manager.data = createEmptyMemoirData();
  manager.data.chapters.WORLD_MODELS.entries.push({
    id: "memoir-entry-heat",
    concept: "heat",
    statement: "Heat participates in an internally inferred relation.",
    confidence: 0.6,
    revision: 1,
  });
  let persistedSnapshot = null;
  manager.saveMemoir = async function() {
    persistedSnapshot = structuredClone(this.data);
    return true;
  };

  // The event's supplied scalar is deliberately low. For BELIEF_UPDATED,
  // auditAgainstBeliefs instead reads the current graph node's mutable blf.
  const changed = await manager.auditAgainstBeliefs(
    "heat",
    0.1,
    "BELIEF_UPDATED",
    "loopy belief propagation update",
  );

  assert.equal(changed, true);
  const updated = manager.data.chapters.WORLD_MODELS.entries[0];
  assert.equal(updated.confidence, 0.9);
  assert.equal(updated.status, "VERIFIED");
  assert.equal(updated.verificationStatus, undefined);
  assert.equal(updated.evidenceValidated, undefined);
  assert.equal(updated.evidenceValidation, undefined);
  assert.ok(persistedSnapshot, "memoir update should be persisted");
  assert.equal(persistedSnapshot.chapters.WORLD_MODELS.entries[0].status, "VERIFIED");
});

test("CascadingBeliefPropagator emits BELIEF_UPDATED without an evidence-validation receipt", async () => {
  const source = await readFile(
    new URL("../src/intel/CascadingBeliefPropagator.js", import.meta.url),
    "utf8",
  );
  const eventStart = source.indexOf('bus.emit("BELIEF_UPDATED"');
  assert.ok(eventStart >= 0, "graph belief propagation should publish its update event");
  const eventEnd = source.indexOf("});", eventStart);
  assert.ok(eventEnd > eventStart, "BELIEF_UPDATED event payload should be bounded and readable");
  const eventPayload = source.slice(eventStart, eventEnd + 3);

  assert.match(eventPayload, /rootLbl:/);
  assert.match(eventPayload, /deltaBlf/);
  assert.match(eventPayload, /postBlf:/);
  assert.doesNotMatch(eventPayload, /evidenceValidation|validationReceipt|validatedClaimIds/);
});


test("BELIEF_UPDATED from graph propagation can mark a memoir entry REFUTED without an evidence receipt", async () => {
  const agent = {
    graph: {
      nodes: new Map([[
        "graph-node-heat",
        {
          id: "graph-node-heat",
          lbl: "heat",
          blf: 0.1,
          evidenceValidated: false,
          evidenceValidation: null,
          verificationStatus: "UNVERIFIED_INTERNAL",
        },
      ]]),
    },
  };
  const manager = new LivingMemoirManager(agent);
  manager.data = createEmptyMemoirData();
  manager.data.chapters.WORLD_MODELS.entries.push({
    id: "memoir-entry-heat",
    concept: "heat",
    statement: "Heat participates in an internally inferred relation.",
    confidence: 0.6,
    revision: 1,
  });
  let persistedSnapshot = null;
  manager.saveMemoir = async function() {
    persistedSnapshot = structuredClone(this.data);
    return true;
  };

  // A low graph BLF is not an evidence-ledger refutation receipt either.
  const changed = await manager.auditAgainstBeliefs(
    "heat",
    0.9,
    "BELIEF_UPDATED",
    "loopy belief propagation update",
  );

  assert.equal(changed, true);
  const updated = manager.data.chapters.WORLD_MODELS.entries[0];
  assert.equal(updated.confidence, 0.1);
  assert.equal(updated.status, "REFUTED");
  assert.match(updated.statement, /refut|empirical/i);
  assert.equal(updated.verificationStatus, undefined);
  assert.equal(updated.evidenceValidated, undefined);
  assert.equal(updated.evidenceValidation, undefined);
  assert.ok(persistedSnapshot, "memoir update should be persisted");
  assert.equal(persistedSnapshot.chapters.WORLD_MODELS.entries[0].status, "REFUTED");
});
