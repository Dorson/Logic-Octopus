import test from "node:test";
import assert from "node:assert/strict";

import { LivingMemoirManager } from "../src/cognition/LivingMemoirManager.js";
import { VFS } from "../src/vfs.js";
import { BitwiseActiveInference } from "../src/intel/BitwiseActiveInference.js";

function createEmptyMemoirData(now = "2026-01-01T00:00:00.000Z") {
  return {
    title: "The Living Memoir Book: Autonomous Epistemic Evolution",
    description: "A chronicle of internal hypotheses, evolving world models, and independently validated insights.",
    schemaVersion: 2,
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

async function withVfsStub(callback, initialFiles = new Map()) {
  const savedFiles = initialFiles;
  const originals = {
    read: VFS.read,
    write: VFS.write,
    commit: VFS.commitPathsToIndexedDB,
  };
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
    VFS.read = originals.read;
    VFS.write = originals.write;
    VFS.commitPathsToIndexedDB = originals.commit;
  }
}

function createNode({ id = "node-four", lbl = "four", blf = 1 } = {}) {
  return {
    id,
    lbl,
    blf,
    act: 1,
    oIds: [],
    flags: 0,
    verificationStatus: "UNVERIFIED_INTERNAL",
    evidenceValidated: false,
    evidenceValidation: null,
  };
}

test("session reflection keeps graph belief separate from evidence confidence", async () => {
  await withVfsStub(async savedFiles => {
    const node = createNode();
    const generated = "Four shares a semantic prototype relation with a tetrad.";
    const manager = new LivingMemoirManager({
      graph: {
        nodes: new Map([[node.id, node]]),
        activeNodeSet: new Set([node.id]),
      },
      generateSentence(nodeId, maxLen) {
        assert.equal(nodeId, node.id);
        assert.equal(maxLen, 8);
        return generated;
      },
    });
    manager.data = createEmptyMemoirData();

    const result = await manager.synthesizeSessionReflection({ trigger: "PROVENANCE_TEST" });
    assert.equal(result.synthesizedCount, 1);

    const persisted = JSON.parse(savedFiles.get(LivingMemoirManager.VFS_JSON_PATH));
    const entry = persisted.chapters.FOUNDATIONS.entries.find(item => item.concept === "four");
    assert.ok(entry);
    assert.equal(entry.internalBelief, 1);
    assert.equal(entry.confidence, null);
    assert.equal(entry.status, "UNVERIFIED_INTERNAL");
    assert.equal(entry.evidenceValidated, false);
    assert.equal(entry.sourceNodeId, node.id);

    const markdown = savedFiles.get(LivingMemoirManager.VFS_MD_PATH);
    assert.match(markdown, /Internal graph belief: 100%/);
    assert.match(markdown, /UNVERIFIED_INTERNAL/);
    assert.doesNotMatch(markdown, /Confidence: 100%/);
    assert.doesNotMatch(markdown, /living axioms/i);
  });
});

test("high BELIEF_UPDATED changes internal graph belief but cannot promote memoir to VERIFIED", async () => {
  await withVfsStub(async () => {
    const node = createNode({ id: "node-heat", lbl: "heat", blf: 0.9 });
    const manager = new LivingMemoirManager({
      graph: { nodes: new Map([[node.id, node]]) },
    });
    manager.data = createEmptyMemoirData();
    manager.data.chapters.WORLD_MODELS.entries.push({
      id: "entry-heat",
      concept: "heat",
      statement: "An internally inferred relation.",
      confidence: null,
      internalBelief: 0.6,
      status: "UNVERIFIED_INTERNAL",
      evidenceValidated: false,
      revision: 1,
    });
    let persisted = null;
    manager.saveMemoir = async function() {
      persisted = structuredClone(this.data);
      return true;
    };

    const changed = await manager.auditAgainstBeliefs(
      "heat", 0.1, "BELIEF_UPDATED", "loopy belief propagation",
    );
    assert.equal(changed, true);
    const entry = manager.data.chapters.WORLD_MODELS.entries[0];
    assert.equal(entry.internalBelief, 0.9);
    assert.equal(entry.confidence, null);
    assert.equal(entry.status, "UNVERIFIED_INTERNAL");
    assert.equal(entry.evidenceValidated, false);
    assert.equal(persisted.chapters.WORLD_MODELS.entries[0].status, "UNVERIFIED_INTERNAL");
  });
});

test("low BELIEF_UPDATED changes internal graph belief but cannot mark memoir REFUTED", async () => {
  await withVfsStub(async () => {
    const node = createNode({ id: "node-heat", lbl: "heat", blf: 0.1 });
    const manager = new LivingMemoirManager({
      graph: { nodes: new Map([[node.id, node]]) },
    });
    manager.data = createEmptyMemoirData();
    manager.data.chapters.WORLD_MODELS.entries.push({
      id: "entry-heat",
      concept: "heat",
      statement: "An internally inferred relation.",
      confidence: null,
      internalBelief: 0.6,
      status: "UNVERIFIED_INTERNAL",
      evidenceValidated: false,
      revision: 1,
    });
    let persisted = null;
    manager.saveMemoir = async function() {
      persisted = structuredClone(this.data);
      return true;
    };

    const changed = await manager.auditAgainstBeliefs(
      "heat", 0.9, "BELIEF_UPDATED", "loopy belief propagation",
    );
    assert.equal(changed, true);
    const entry = manager.data.chapters.WORLD_MODELS.entries[0];
    assert.equal(entry.internalBelief, 0.1);
    assert.equal(entry.confidence, null);
    assert.equal(entry.status, "UNVERIFIED_INTERNAL");
    assert.doesNotMatch(entry.statement, /Corrected via Empirical Verification/);
    assert.equal(persisted.chapters.WORLD_MODELS.entries[0].status, "UNVERIFIED_INTERNAL");
  });
});

test("ASSUMPTION_VERIFIED without an authenticated evidence receipt cannot promote status", async () => {
  await withVfsStub(async () => {
    const node = createNode({ id: "node-heat", lbl: "heat", blf: 0.92 });
    const manager = new LivingMemoirManager({
      graph: { nodes: new Map([[node.id, node]]) },
      epistemicEvidenceLedger: {
        isValidationRecord: () => false,
      },
    });
    manager.data = createEmptyMemoirData();
    manager.data.chapters.WORLD_MODELS.entries.push({
      id: "entry-heat",
      concept: "heat",
      statement: "An internally inferred relation.",
      claimId: "claim-heat",
      confidence: null,
      internalBelief: 0.6,
      status: "UNVERIFIED_INTERNAL",
      evidenceValidated: false,
      revision: 1,
    });
    const changed = await manager.auditAgainstBeliefs(
      "heat",
      0.99,
      "VERIFIED",
      "untrusted event payload",
      { validated: true, status: "VERIFIED", validatedClaimIds: ["claim-heat"] },
    );
    assert.equal(changed, true);
    const entry = manager.data.chapters.WORLD_MODELS.entries[0];
    assert.equal(entry.status, "UNVERIFIED_INTERNAL");
    assert.equal(entry.evidenceValidated, false);
    assert.equal(entry.confidence, null);
    assert.equal(entry.internalBelief, 0.92);
  });
});

test("legacy unreceipted confidence and verification labels migrate to internal graph belief", async () => {
  await withVfsStub(async savedFiles => {
    const legacy = createEmptyMemoirData();
    legacy.description = "A self-curated chronicle of verified insights.";
    legacy.chapters.FOUNDATIONS.title = "Epistemic Foundations & Semantic Axioms";
    legacy.chapters.FOUNDATIONS.entries.push({
      id: "legacy-four",
      concept: "four",
      statement: "A legacy graph-generated association.",
      confidence: 1,
      status: "VERIFIED",
      revision: 2,
    });
    savedFiles.set(LivingMemoirManager.VFS_JSON_PATH, JSON.stringify(legacy));

    const manager = new LivingMemoirManager({ graph: { nodes: new Map() } });
    await manager.loadOrCreateMemoir();

    const entry = manager.data.chapters.FOUNDATIONS.entries[0];
    assert.equal(entry.internalBelief, 1);
    assert.equal(entry.confidence, null);
    assert.equal(entry.status, "UNVERIFIED_INTERNAL");
    assert.equal(entry.evidenceValidated, false);
    assert.equal(entry.legacyStatus, "VERIFIED");
    assert.equal(manager.data.schemaVersion, 2);
    assert.equal(
      manager.data.chapters.FOUNDATIONS.title,
      "Epistemic Foundations & Provisional Models"
    );

    const persisted = JSON.parse(savedFiles.get(LivingMemoirManager.VFS_JSON_PATH));
    assert.equal(persisted.chapters.FOUNDATIONS.entries[0].status, "UNVERIFIED_INTERNAL");
    assert.equal(persisted.chapters.FOUNDATIONS.entries[0].internalBelief, 1);
  });
});

test("manual memoir edits do not invent confidence and invalidate prior evidence scope", async () => {
  await withVfsStub(async () => {
    const manager = new LivingMemoirManager({});
    manager.data = createEmptyMemoirData();
    manager.data.chapters.FOUNDATIONS.entries.push({
      id: "entry-four",
      concept: "four",
      statement: "Previously validated statement.",
      claimId: "claim-four",
      confidence: 0.95,
      internalBelief: 0.8,
      status: "VERIFIED",
      evidenceValidated: true,
      evidenceProvenance: {
        source: "EpistemicEvidenceLedger",
        validatedClaimId: "claim-four",
      },
      revision: 2,
    });
    manager.saveMemoir = async () => true;

    await manager.editMemoir(
      "FOUNDATIONS",
      "four",
      "A changed statement that no longer matches the original evidence.",
      "Provenance scope regression test",
    );
    const edited = manager.data.chapters.FOUNDATIONS.entries[0];
    assert.equal(edited.status, "UNVERIFIED_INTERNAL");
    assert.equal(edited.evidenceValidated, false);
    assert.equal(edited.confidence, null);
    assert.equal(edited.internalBelief, 0.8);
    assert.equal(edited.supersededEvidence.status, "VERIFIED");
  });

  await withVfsStub(async () => {
    const manager = new LivingMemoirManager({});
    manager.data = createEmptyMemoirData();
    manager.saveMemoir = async () => true;
    await manager.editMemoir("FOUNDATIONS", "new idea", "A new autonomous hypothesis.");
    const created = manager.data.chapters.FOUNDATIONS.entries[0];
    assert.equal(created.confidence, null);
    assert.equal(created.internalBelief, null);
    assert.equal(created.status, "UNVERIFIED_INTERNAL");
    assert.equal(created.evidenceValidated, false);
  });
});


test("chapter-specific memoir reads expose internal-only status and graph-belief label", async () => {
  await withVfsStub(async () => {
    const manager = new LivingMemoirManager({});
    manager.data = createEmptyMemoirData();
    manager.data.chapters.FOUNDATIONS.entries.push({
      id: "entry-four",
      concept: "four",
      statement: "An internally generated semantic association.",
      status: "UNVERIFIED_INTERNAL",
      evidenceValidated: false,
      confidence: null,
      internalBelief: 1,
      revision: 1,
    });
    const text = await manager.readMemoir("FOUNDATIONS");
    assert.match(text, /UNVERIFIED_INTERNAL/);
    assert.match(text, /internal graph belief 100%/);
    assert.match(text, /not independently validated/);
  });
});

test("an authenticated exact-claim evidence receipt can be retained as validated provenance", async () => {
  await withVfsStub(async savedFiles => {
    const node = createNode({ id: "node-heat", lbl: "heat", blf: 0.92 });
    const receipt = {
      validated: true,
      status: "VERIFIED",
      validatedClaimIds: ["claim-heat"],
      evidenceGain: 0.61,
      confidence: 0.93,
    };
    const manager = new LivingMemoirManager({
      graph: { nodes: new Map([[node.id, node]]) },
      epistemicEvidenceLedger: {
        isValidationRecord: record => record === receipt,
      },
    });
    manager.data = createEmptyMemoirData();
    manager.data.chapters.WORLD_MODELS.entries.push({
      id: "entry-heat",
      claimId: "claim-heat",
      concept: "heat",
      statement: "A claim with a matching evidence receipt.",
      confidence: null,
      internalBelief: 0.6,
      status: "UNVERIFIED_INTERNAL",
      evidenceValidated: false,
      revision: 1,
    });
    manager.saveMemoir = async () => true;

    const changed = await manager.auditAgainstBeliefs(
      "heat", 0.1, "ASSUMPTION_VERIFIED", "claim-level validation", receipt,
    );
    assert.equal(changed, true);
    const entry = manager.data.chapters.WORLD_MODELS.entries[0];
    assert.equal(entry.status, "VERIFIED");
    assert.equal(entry.evidenceValidated, true);
    assert.equal(entry.confidence, 0.93);
    assert.equal(entry.evidenceProvenance.source, "EpistemicEvidenceLedger");
    assert.equal(entry.evidenceProvenance.validatedClaimId, "claim-heat");
    assert.equal(entry.evidenceProvenance.status, "VERIFIED");
    assert.equal(entry.evidenceProvenance.evidenceGain, 0.61);
    const persisted = JSON.parse(savedFiles.get(LivingMemoirManager.VFS_JSON_PATH));
    assert.equal(persisted.chapters.WORLD_MODELS.entries[0].status, "VERIFIED");
    assert.equal(persisted.chapters.WORLD_MODELS.entries[0].evidenceValidated, true);
    assert.match(savedFiles.get(LivingMemoirManager.VFS_MD_PATH), /Evidence confidence: 93%/);
  });
});


test("repeating an unchanged graph-generated statement preserves its existing evidence receipt", async () => {
  await withVfsStub(async savedFiles => {
    const node = createNode({ id: "node-heat", lbl: "heat", blf: 0.94 });
    const rawStatement = "Heat has a validated relationship with thermal energy.";
    const statement = BitwiseActiveInference.compactLinguisticExpression(rawStatement) || rawStatement;
    const manager = new LivingMemoirManager({
      graph: {
        nodes: new Map([[node.id, node]]),
        activeNodeSet: new Set([node.id]),
      },
      generateSentence() {
        return statement;
      },
    });
    manager.data = createEmptyMemoirData();
    manager.data.chapters.WORLD_MODELS.entries.push({
      id: "entry-heat",
      claimId: "claim-heat",
      concept: "heat",
      statement,
      confidence: 0.91,
      internalBelief: 0.7,
      status: "VERIFIED",
      evidenceValidated: true,
      evidenceProvenance: {
        source: "EpistemicEvidenceLedger",
        validatedClaimId: "claim-heat",
        status: "VERIFIED",
        evidenceGain: 0.6,
        validatedAt: "2026-01-01T00:00:00.000Z",
      },
      revision: 1,
    });

    await manager.synthesizeSessionReflection({ trigger: "UNCHANGED_VALIDATED_STATEMENT" });
    const entry = manager.data.chapters.WORLD_MODELS.entries[0];
    assert.equal(entry.status, "VERIFIED");
    assert.equal(entry.evidenceValidated, true);
    assert.equal(entry.confidence, 0.91);
    assert.equal(entry.claimId, "claim-heat");
    assert.equal(entry.internalBelief, 0.94);

    const persisted = JSON.parse(savedFiles.get(LivingMemoirManager.VFS_JSON_PATH));
    assert.equal(persisted.chapters.WORLD_MODELS.entries[0].status, "VERIFIED");
    assert.match(savedFiles.get(LivingMemoirManager.VFS_MD_PATH), /Evidence confidence: 91%/);
  });
});

test("reflection compaction retains authenticated causal revisions ahead of unverified entries", async () => {
  await withVfsStub(async () => {
    const node = createNode({ id: "node-thermo", lbl: "thermodynamics", blf: 0.94 });
    const manager = new LivingMemoirManager({
      graph: {
        nodes: new Map([[node.id, node]]),
        activeNodeSet: new Set([node.id]),
      },
      generateSentence() {
        return "Thermodynamics relates to energy transfer in physical systems.";
      },
    });
    manager.data = createEmptyMemoirData();
    const chapter = manager.data.chapters.WORLD_MODELS;
    for (let index = 0; index < 12; index++) {
      chapter.entries.push({
        id: "internal-" + index,
        concept: "internal concept " + index,
        statement: "Unverified internal concept " + index,
        confidence: null,
        internalBelief: 1,
        status: "UNVERIFIED_INTERNAL",
        evidenceValidated: false,
        revision: 1,
      });
    }
    chapter.entries.push({
      id: "validated-causal-entry",
      concept: "treatment -> outcome",
      claimId: "causal-revision:treatment -> outcome | grounds",
      statement: "A scoped causal intervention was independently validated.",
      confidence: null,
      status: "THEORY_REVISED",
      evidenceValidated: true,
      evidenceProvenance: {
        source: "CausalInterventionVerifier",
        validatedClaimId: "causal-revision:treatment -> outcome | grounds",
        treatment: "treatment",
        outcome: "outcome",
        confounder: "grounds",
        validatedAt: "2026-01-01T00:00:00.000Z",
      },
      revision: 1,
    });

    await manager.synthesizeSessionReflection({ trigger: "MEMOIR_CHAPTER_CAP_TEST" });
    assert.equal(chapter.entries.length, 12);
    const retained = chapter.entries.find(entry => entry.id === "validated-causal-entry");
    assert.ok(retained, "authenticated evidence should survive the chapter capacity prune");
    assert.equal(retained.status, "THEORY_REVISED");
    assert.equal(retained.evidenceValidated, true);
    assert.equal(retained.evidenceProvenance.source, "CausalInterventionVerifier");
  });
});
