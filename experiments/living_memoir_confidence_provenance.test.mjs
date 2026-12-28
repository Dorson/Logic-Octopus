import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { LivingMemoirManager } from "../src/cognition/LivingMemoirManager.js";
import { VFS } from "../src/vfs.js";

function createEmptyMemoirData(now = "2026-01-01T00:00:00.000Z") {
  return {
    title: "The Living Memoir Book: Autonomous Epistemic Evolution",
    description: "A compact chronicle of internal hypotheses, semantic associations, and separately evidence-validated findings.",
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

async function withVfsStub(initialFiles, callback) {
  const savedFiles = new Map(initialFiles || []);
  const originalRead = VFS.read;
  const originalWrite = VFS.write;
  const originalCommit = VFS.commitPathsToIndexedDB;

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
    return await callback(savedFiles);
  } finally {
    VFS.read = originalRead;
    VFS.write = originalWrite;
    VFS.commitPathsToIndexedDB = originalCommit;
  }
}

function internalGraphNode(id, label, blf) {
  return {
    id,
    lbl: label,
    blf,
    act: 1,
    oIds: [],
    flags: 0,
    evidenceValidated: false,
    evidenceValidation: null,
    verificationStatus: "UNVERIFIED_INTERNAL",
  };
}

test("session reflection stores graph belief separately and does not present it as evidence confidence", async () => {
  await withVfsStub(new Map(), async savedFiles => {
    const node = internalGraphNode("graph-node-four", "four", 1);
    const agent = {
      graph: {
        nodes: new Map([[node.id, node]]),
        activeNodeSet: new Set([node.id]),
      },
      generateSentence(nodeId, maxLen) {
        assert.equal(nodeId, node.id);
        assert.equal(maxLen, 8);
        return "Four shares a synonymous octet cluster with a tetrad.";
      },
    };
    const manager = new LivingMemoirManager(agent);
    manager.data = createEmptyMemoirData();

    const result = await manager.synthesizeSessionReflection({
      trigger: "MEMOIR_PROVENANCE_REGRESSION",
    });

    assert.equal(result.synthesizedCount, 1);
    const persisted = JSON.parse(savedFiles.get(LivingMemoirManager.VFS_JSON_PATH));
    const entry = persisted.chapters.FOUNDATIONS.entries.find(item => item.concept === "four");
    const markdown = savedFiles.get(LivingMemoirManager.VFS_MD_PATH);

    assert.ok(entry);
    assert.equal(entry.graphBelief, 1);
    assert.equal(entry.confidence, undefined);
    assert.equal(entry.status, "UNVERIFIED_INTERNAL");
    assert.equal(entry.epistemicStatus, "UNVERIFIED_INTERNAL");
    assert.equal(entry.evidenceValidated, false);
    assert.match(markdown, /Graph belief: 100% \(internal; not independently validated\)/);
    assert.doesNotMatch(markdown, /Confidence: 100%/);
    assert.doesNotMatch(markdown, /living axioms|chronicle of verified insights/i);
  });
});

test("BELIEF_UPDATED changes only graph belief and cannot verify or refute a memoir entry", async () => {
  await withVfsStub(new Map(), async savedFiles => {
    const node = internalGraphNode("graph-node-heat", "heat", 0.9);
    const agent = { graph: { nodes: new Map([[node.id, node]]) } };
    const manager = new LivingMemoirManager(agent);
    manager.data = createEmptyMemoirData();
    const statement = "Heat has an internally inferred relation to the model.";
    manager.data.chapters.WORLD_MODELS.entries.push({
      id: "memoir-entry-heat",
      concept: "heat",
      statement,
      graphBelief: 0.5,
      status: "UNVERIFIED_INTERNAL",
      epistemicStatus: "UNVERIFIED_INTERNAL",
      evidenceValidated: false,
      revision: 1,
    });

    assert.equal(await manager.auditAgainstBeliefs("heat", 0.1, "BELIEF_UPDATED"), true);
    let entry = manager.data.chapters.WORLD_MODELS.entries[0];
    assert.equal(entry.graphBelief, 0.9);
    assert.equal(entry.confidence, undefined);
    assert.equal(entry.status, "UNVERIFIED_INTERNAL");
    assert.equal(entry.statement, statement);

    node.blf = 0.1;
    assert.equal(await manager.auditAgainstBeliefs("heat", 0.9, "BELIEF_UPDATED"), true);
    entry = manager.data.chapters.WORLD_MODELS.entries[0];
    assert.equal(entry.graphBelief, 0.1);
    assert.equal(entry.status, "UNVERIFIED_INTERNAL");
    assert.equal(entry.statement, statement);
    assert.equal(entry.evidenceValidated, false);

    const persisted = JSON.parse(savedFiles.get(LivingMemoirManager.VFS_JSON_PATH));
    assert.equal(persisted.chapters.WORLD_MODELS.entries[0].status, "UNVERIFIED_INTERNAL");
  });
});

test("BELIEF_UPDATED preserves a separately validated causal revision and its confidence", async () => {
  await withVfsStub(new Map(), async () => {
    const node = internalGraphNode("graph-node-causal", "rainfall", 0.8);
    const agent = { graph: { nodes: new Map([[node.id, node]]) } };
    const manager = new LivingMemoirManager(agent);
    manager.data = createEmptyMemoirData();
    const validatedEntry = {
      id: "validated-causal-entry",
      concept: "heat",
      statement: "Independently evaluated intervention supports this causal revision.",
      confidence: 0.95,
      graphBelief: 0.6,
      status: "THEORY_REVISED",
      epistemicStatus: "THEORY_REVISED",
      evidenceValidated: true,
      evidenceProvenance: {
        type: "CAUSAL_INTERVENTION_VERIFIER",
        validated: true,
        validatedAt: "2026-01-01T00:00:00.000Z",
        scope: { treatment: "rainfall", outcome: "erosion", confounder: "slope" },
      },
      revision: 1,
    };
    manager.data.chapters.WORLD_MODELS.entries.push(validatedEntry);

    assert.equal(await manager.auditAgainstBeliefs("rainfall", 0.1, "BELIEF_UPDATED"), true);
    const entry = manager.data.chapters.WORLD_MODELS.entries[0];
    assert.equal(entry.graphBelief, 0.8);
    assert.equal(entry.confidence, 0.95);
    assert.equal(entry.status, "THEORY_REVISED");
    assert.equal(entry.evidenceValidated, true);
    assert.equal(entry.evidenceProvenance.type, "CAUSAL_INTERVENTION_VERIFIER");

    const originalStatement = entry.statement;
    await manager.synthesizeSessionReflection({ trigger: "VALIDATED_ENTRY_PRESERVATION" });
    const afterReflection = manager.data.chapters.WORLD_MODELS.entries[0];
    assert.equal(afterReflection.statement, originalStatement);
    assert.equal(afterReflection.confidence, 0.95);
    assert.equal(afterReflection.status, "THEORY_REVISED");
    assert.equal(afterReflection.evidenceValidated, true);
  });
});

test("unreceipted assumption status events cannot promote a memoir entry", async () => {
  await withVfsStub(new Map(), async () => {
    const manager = new LivingMemoirManager({});
    manager.data = createEmptyMemoirData();
    manager.data.chapters.FOUNDATIONS.entries.push({
      id: "memoir-entry-logic",
      concept: "logic",
      statement: "An internally inferred relation.",
      graphBelief: 0.9,
      status: "UNVERIFIED_INTERNAL",
      epistemicStatus: "UNVERIFIED_INTERNAL",
      evidenceValidated: false,
      revision: 1,
    });

    const changed = await manager.auditAgainstBeliefs("logic", 0.99, "VERIFIED", "no receipt");
    assert.equal(changed, false);
    assert.equal(manager.data.chapters.FOUNDATIONS.entries[0].status, "UNVERIFIED_INTERNAL");
  });
});

test("legacy confidence and factual status are migrated to graph belief and historical labels", async () => {
  const legacy = createEmptyMemoirData();
  legacy.description = "A self-curated, non-bloating living chronicle of verified insights, world models, and moral wisdom.";
  legacy.chapters.FOUNDATIONS.title = "Epistemic Foundations & Semantic Axioms";
  legacy.chapters.FOUNDATIONS.entries.push(
    {
      id: "legacy-verified",
      concept: "heat",
      statement: "A legacy statement.",
      confidence: 0.99,
      status: "VERIFIED",
      revision: 4,
    },
    {
      id: "legacy-theory",
      concept: "rainfall -> erosion",
      statement: "A legacy causal revision.",
      confidence: 0.95,
      status: "THEORY_REVISED",
      revision: 2,
    },
  );

  const initial = new Map([[LivingMemoirManager.VFS_JSON_PATH, JSON.stringify(legacy)]]);
  await withVfsStub(initial, async savedFiles => {
    const manager = new LivingMemoirManager({});
    await manager.loadOrCreateMemoir();

    const migrated = JSON.parse(savedFiles.get(LivingMemoirManager.VFS_JSON_PATH));
    const verified = migrated.chapters.FOUNDATIONS.entries.find(entry => entry.id === "legacy-verified");
    const theory = migrated.chapters.FOUNDATIONS.entries.find(entry => entry.id === "legacy-theory");

    assert.equal(verified.graphBelief, 0.99);
    assert.equal(verified.confidence, undefined);
    assert.equal(verified.status, "UNVERIFIED_INTERNAL");
    assert.equal(verified.legacyStatus, "VERIFIED");
    assert.equal(verified.evidenceValidated, false);

    assert.equal(theory.graphBelief, undefined);
    assert.equal(theory.legacyConfidence, 0.95);
    assert.equal(theory.confidence, undefined);
    assert.equal(theory.status, "UNVERIFIED_INTERNAL");
    assert.equal(theory.legacyStatus, "THEORY_REVISED");
    assert.equal(theory.evidenceValidated, false);

    assert.equal(migrated.description.includes("verified insights"), false);
    assert.equal(migrated.chapters.FOUNDATIONS.title, "Epistemic Foundations & Internal Associations");
  });
});

test("authorized causal intervention revisions retain explicit evidence provenance", async () => {
  const validationRecord = Object.freeze({ id: "causal-receipt-test" });
  await withVfsStub(new Map(), async savedFiles => {
    const agent = {
      causalInterventionVerifier: {
        async isValidatedIntervention(record, scope) {
          return record === validationRecord &&
            scope.treatment === "rainfall" &&
            scope.outcome === "erosion" &&
            scope.confounder === "slope";
        },
      },
    };
    const manager = new LivingMemoirManager(agent);
    manager.data = createEmptyMemoirData();

    const result = await manager.recordScientificRevision(
      "rainfall",
      "erosion",
      "slope",
      "Validated causal intervention revision.",
      validationRecord,
    );

    assert.equal(result, true);
    const persisted = JSON.parse(savedFiles.get(LivingMemoirManager.VFS_JSON_PATH));
    const entry = persisted.chapters.WORLD_MODELS.entries.find(item =>
      item.concept === "rainfall -> erosion"
    );
    assert.ok(entry);
    assert.equal(entry.status, "THEORY_REVISED");
    assert.equal(entry.epistemicStatus, "THEORY_REVISED");
    assert.equal(entry.evidenceValidated, true);
    assert.equal(entry.evidenceProvenance.type, "CAUSAL_INTERVENTION_VERIFIER");
    assert.equal(entry.evidenceProvenance.validated, true);
    assert.equal(entry.confidence, 0.95);
    assert.equal(await manager.recordScientificRevision(
      "rainfall", "erosion", "slope", "replay attempt", validationRecord
    ), false);
  });
});

test("editing a previously validated memoir entry withdraws its evidence status", async () => {
  await withVfsStub(new Map(), async () => {
    const manager = new LivingMemoirManager({});
    manager.data = createEmptyMemoirData();
    manager.data.chapters.FOUNDATIONS.entries.push({
      id: "validated-manual-edit",
      concept: "logic",
      statement: "A previously validated statement.",
      confidence: 0.95,
      status: "VERIFIED",
      epistemicStatus: "VERIFIED",
      evidenceValidated: true,
      evidenceProvenance: {
        type: "EPISTEMIC_EVIDENCE_LEDGER",
        validated: true,
        validatedAt: "2026-01-01T00:00:00.000Z",
      },
      revision: 1,
    });

    const result = await manager.editMemoir(
      "FOUNDATIONS",
      "logic",
      "An unverified autonomous rewrite.",
      "provenance regression test",
    );
    assert.match(result, /Successfully updated/);
    const entry = manager.data.chapters.FOUNDATIONS.entries[0];
    assert.equal(entry.confidence, undefined);
    assert.equal(entry.status, "UNVERIFIED_INTERNAL");
    assert.equal(entry.epistemicStatus, "UNVERIFIED_INTERNAL");
    assert.equal(entry.evidenceValidated, false);
    assert.equal(entry.legacyStatus, "VERIFIED");
    assert.equal(entry.graphBelief, undefined);
    assert.equal(entry.legacyConfidence, 0.95);
  });
});

test("GraphManager repeated-label reinforcement remains an internal graph scalar", async () => {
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

test("BELIEF_UPDATED event contains belief metadata but no evidence-validation receipt", async () => {
  const source = await readFile(
    new URL("../src/intel/CascadingBeliefPropagator.js", import.meta.url),
    "utf8",
  );
  const eventStart = source.indexOf('bus.emit("BELIEF_UPDATED"');
  assert.ok(eventStart >= 0);
  const eventEnd = source.indexOf("});", eventStart);
  assert.ok(eventEnd > eventStart);
  const eventPayload = source.slice(eventStart, eventEnd + 3);
  assert.match(eventPayload, /rootLbl:/);
  assert.match(eventPayload, /deltaBlf/);
  assert.match(eventPayload, /postBlf:/);
  assert.doesNotMatch(eventPayload, /evidenceValidation|validationReceipt|validatedClaimIds/);
});
