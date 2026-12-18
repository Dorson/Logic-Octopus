import test from "node:test";
import assert from "node:assert/strict";
import { EpistemicArtifactSynthesizer, MAX_DURABLE_ARTIFACTS, isDurableEpistemicArtifact } from "../src/cognition/EpistemicArtifactSynthesizer.js";
import { VFS } from "../src/vfs.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";

function stubVfs(t) {
  const keys = [
    "files", "_dirtySet", "_totalSize", "write", "append", "read",
    "delete", "list", "save", "commitPathsToIndexedDB"
  ];
  const original = Object.fromEntries(keys.map(key => [key, VFS[key]]));
  const files = new Map();
  const dirty = new Set();
  const writes = [];
  const appends = [];
  const commits = [];
  const deletes = [];
  const state = { failNextCommit: false };

  VFS.files = files;
  VFS._dirtySet = dirty;
  VFS._totalSize = 0;

  VFS.write = async (path, content, metadata = {}) => {
    const old = files.get(path);
    const size = content?.byteLength ?? content?.length ?? 0;
    VFS._totalSize += size - (old?.size || 0);
    files.set(path, {
      path, content, size, metadata: { ...metadata }, origin: metadata.origin || "external",
      isScratchpad: metadata.isScratchpad === true,
      generatedBySelf: metadata.generatedBySelf === true
    });
    dirty.add(path);
    writes.push({ path, content, metadata: { ...metadata } });
    return true;
  };

  VFS.append = async (path, content, metadata = {}) => {
    const old = files.get(path);
    const next = (old?.content || "") + content;
    const size = next.length;
    VFS._totalSize += size - (old?.size || 0);
    files.set(path, {
      path, content: next, size, metadata: { ...metadata }, origin: metadata.origin || "external",
      isScratchpad: metadata.isScratchpad === true,
      generatedBySelf: metadata.generatedBySelf === true
    });
    dirty.add(path);
    appends.push({ path, content, metadata: { ...metadata } });
    return true;
  };

  VFS.read = async path => files.get(path)?.content ?? null;

  VFS.delete = async path => {
    const old = files.get(path);
    if (!old) return false;
    files.delete(path);
    VFS._totalSize -= old.size || 0;
    dirty.add(path);
    deletes.push(path);
    return true;
  };

  VFS.list = prefix => [...files.keys()].filter(path => path.startsWith(prefix)).sort();

  VFS.save = async () => {
    dirty.clear();
    return true;
  };

  VFS.commitPathsToIndexedDB = async paths => {
    if (state.failNextCommit) {
      state.failNextCommit = false;
      throw new Error("synthetic IndexedDB transaction failure");
    }
    for (const path of paths) {
      if (!files.has(path)) throw new Error("missing transaction path: " + path);
    }
    commits.push([...paths]);
    for (const path of paths) dirty.delete(path);
    return { status: "COMMITTED", storage: "INDEXEDDB", paths: [...paths], count: paths.length };
  };

  t.after(() => {
    for (const key of keys) VFS[key] = original[key];
  });

  return { files, dirty, writes, appends, commits, deletes, state };
}

function makeAgent() {
  return {
    epistemicEvidenceLedger: {
      isValidationRecord: record => record?.testReceipt === true
    },
    thoughtSelector: {
      wisdomScore: 0.25,
      getWisdomStatus: () => ({ wisdomTitle: "Nascent Mind", maturityPct: 0.25 })
    }
  };
}

function verifiedThought(index) {
  const claimId = "claim-" + index;
  return {
    premise: "Validated claim " + index,
    conclusionText: "The test claim " + index + " is supported by its validation receipt.",
    verificationStatus: "VERIFIED",
    evidenceValidation: {
      testReceipt: true,
      validated: true,
      status: "VERIFIED",
      evidenceGain: 0.8,
      validatedClaimIds: [claimId]
    },
    steps: [{
      tag: "[PROVEN]",
      claimId,
      concept: "test-concept-" + index,
      premise: "The test claim " + index + " is supported.",
      entailment: 0.95
    }]
  };
}

test("unverified thought-chain artifacts remain ephemeral and bounded in memory", async t => {
  const io = stubVfs(t);
  const synthesizer = new EpistemicArtifactSynthesizer(makeAgent());

  for (let index = 0; index < 100; index++) {
    const artifact = await synthesizer.synthesizeArtifact({
      premise: "Routine internal reflection " + index,
      conclusionText: "A provisional internal association " + index,
      verificationStatus: "FRONTIER",
      internalProgressScore: 0.2,
      steps: [{ tag: "[PROVEN]", concept: "internal-only-" + index, premise: "Internal support only." }]
    });
    assert.equal(artifact.evidenceValidated, false);
    assert.equal(artifact.persistenceStatus, "EPHEMERAL_UNVERIFIED");
    assert.equal(artifact.storagePath, null);
  }

  assert.equal(io.writes.length, 0, "ordinary unverified chains must not write VFS files");
  assert.equal(io.appends.length, 0, "ordinary unverified chains must not append artifact summaries");
  assert.equal(io.commits.length, 0, "ordinary unverified chains must not commit IndexedDB records");
  assert.equal(io.files.size, 0, "ordinary unverified chains must not grow the artifact directory");
  assert.equal(synthesizer.totalArtifacts, 100);
  assert.equal(synthesizer.getRecentArtifacts(100).length, 25);
  assert.equal(isDurableEpistemicArtifact({ evidenceValidated: false, theorems: [{ statement: "x" }] }), false);
  assert.equal(isDurableEpistemicArtifact({ evidenceValidated: true, theorems: [], dialecticTriads: [] }), false);
});

test("independently validated epistemic content persists as one JSON record", async t => {
  const io = stubVfs(t);
  const synthesizer = new EpistemicArtifactSynthesizer(makeAgent());
  const artifact = await synthesizer.synthesizeArtifact(verifiedThought(1));

  assert.equal(artifact.persistenceStatus, "DURABLE_VERIFIED");
  assert.equal(artifact.evidenceValidated, true);
  assert.ok(artifact.storagePath);
  assert.equal(artifact.theorems.length, 1);

  const artifactPaths = [...io.files.keys()].filter(path => /^\/artifacts\/epistemic_brief_.+\.json$/.test(path));
  const markdownPaths = [...io.files.keys()].filter(path => /^\/artifacts\/epistemic_brief_.+\.md$/.test(path));
  assert.deepEqual(artifactPaths, [artifact.storagePath]);
  assert.equal(markdownPaths.length, 0, "Markdown is generated in memory, not duplicated as a permanent VFS file");

  const storedArtifact = JSON.parse(io.files.get(artifact.storagePath).content);
  assert.equal(storedArtifact.schemaVersion, 1);
  assert.equal(storedArtifact.persistenceStatus, "DURABLE_VERIFIED");
  assert.equal(storedArtifact.storagePath, artifact.storagePath);
  assert.equal(storedArtifact.validationProvenance.source, "EpistemicEvidenceLedger");
  assert.deepEqual(storedArtifact.validationProvenance.validatedClaimIds, ["claim-1"]);
  assert.equal(storedArtifact.conclusionSummaryStatus, "INTERNAL_NOT_INDEPENDENTLY_VERIFIED");
  assert.equal(Object.hasOwn(storedArtifact, "markdownSummary"), false);
  assert.equal(Object.hasOwn(storedArtifact, "provisionalPropositions"), false);
  assert.equal(Object.hasOwn(storedArtifact, "candidateSyntheses"), false);
  assert.equal(io.files.get(artifact.storagePath).metadata.generatedBySelf, true);

  const index = JSON.parse(io.files.get("/artifacts/index.json").content);
  assert.equal(index.length, 1);
  assert.equal(index[0].jsonFile, artifact.storagePath);
  assert.equal(index[0].mdFile, null);
  assert.equal(io.commits.length, 1);
  assert.deepEqual(new Set(io.commits[0]), new Set([artifact.storagePath, "/artifacts/index.json"]));
  assert.equal(io.files.get("/artifacts/index.json").metadata.generatedBySelf, true);
  assert.ok(io.appends.some(entry => entry.path === "/memory/scratchpad.txt"));
});

test("artifact/index transaction failure rolls back the new record and does not advertise a path", async t => {
  const io = stubVfs(t);
  io.state.failNextCommit = true;
  const synthesizer = new EpistemicArtifactSynthesizer(makeAgent());

  const artifact = await synthesizer.synthesizeArtifact(verifiedThought(2));

  assert.equal(artifact.persistenceStatus, "PERSISTENCE_FAILED");
  assert.equal(artifact.storagePath, null);
  assert.equal(io.files.has("/artifacts/index.json"), false);
  assert.equal([...io.files.keys()].some(path => /^\/artifacts\/epistemic_brief_.+\.json$/.test(path)), false);
  assert.equal(io.appends.length, 0);
});

test("retention prunes physical files when the durable catalogue exceeds its cap", async t => {
  const io = stubVfs(t);
  const synthesizer = new EpistemicArtifactSynthesizer(makeAgent());
  let firstPath = null;

  for (let index = 1; index <= MAX_DURABLE_ARTIFACTS + 1; index++) {
    const artifact = await synthesizer.synthesizeArtifact(verifiedThought(index));
    if (index === 1) firstPath = artifact.storagePath;
  }

  const index = JSON.parse(io.files.get("/artifacts/index.json").content);
  const records = [...io.files.keys()].filter(path => /^\/artifacts\/epistemic_brief_.+\.json$/.test(path));
  const markdown = [...io.files.keys()].filter(path => /^\/artifacts\/epistemic_brief_.+\.md$/.test(path));

  assert.equal(index.length, MAX_DURABLE_ARTIFACTS);
  assert.equal(records.length, MAX_DURABLE_ARTIFACTS);
  assert.equal(markdown.length, 0);
  assert.equal(io.files.has(firstPath), false, "the oldest evicted artifact file must be deleted");
  assert.equal(index.some(entry => entry.jsonFile === firstPath), false);
  assert.ok(io.deletes.includes(firstPath));
});

test("evicting a legacy indexed artifact also removes its old Markdown duplicate", async t => {
  const io = stubVfs(t);
  const legacyIndex = [];
  for (let index = 0; index < MAX_DURABLE_ARTIFACTS; index++) {
    const id = "legacy-" + index;
    const jsonFile = "/artifacts/epistemic_brief_" + id + ".json";
    const mdFile = index === MAX_DURABLE_ARTIFACTS - 1 ? "/artifacts/epistemic_brief_" + id + ".md" : null;
    const record = {
      id,
      index,
      jsonFile,
      mdFile,
      evidenceValidated: true,
      status: "VERIFIED"
    };
    legacyIndex.push(record);
    io.files.set(jsonFile, { path: jsonFile, content: "{}", size: 2 });
    if (mdFile) io.files.set(mdFile, { path: mdFile, content: "legacy report", size: 13 });
  }
  io.files.set("/artifacts/index.json", {
    path: "/artifacts/index.json",
    content: JSON.stringify(legacyIndex),
    size: JSON.stringify(legacyIndex).length
  });

  const synthesizer = new EpistemicArtifactSynthesizer(makeAgent());
  await synthesizer.synthesizeArtifact(verifiedThought(999));

  assert.equal(io.files.has("/artifacts/epistemic_brief_legacy-49.json"), false);
  assert.equal(io.files.has("/artifacts/epistemic_brief_legacy-49.md"), false);
  assert.ok(io.deletes.includes("/artifacts/epistemic_brief_legacy-49.md"));
});

test("concurrent verified chains do not overwrite each other's catalogue entries", async t => {
  const io = stubVfs(t);
  const synthesizer = new EpistemicArtifactSynthesizer(makeAgent());

  const artifacts = await Promise.all(
    Array.from({ length: 12 }, (_, index) => synthesizer.synthesizeArtifact(verifiedThought(2000 + index)))
  );

  const index = JSON.parse(io.files.get("/artifacts/index.json").content);
  assert.equal(index.length, 12);
  assert.equal(new Set(index.map(entry => entry.id)).size, 12);
  assert.equal(new Set(artifacts.map(artifact => artifact.storagePath)).size, 12);
  assert.equal([...io.files.keys()].filter(path => /^\/artifacts\/epistemic_brief_.+\.json$/.test(path)).length, 12);
});

test("artifact directory paths are classified as internal but not scratchpad content", () => {
  const result = VFS._classifyFileOrigin("/artifacts/epistemic_brief_test.md");
  assert.equal(result.origin, "self");
  assert.equal(result.generatedBySelf, true);
  assert.equal(result.isScratchpad, false);
});


test("rolling thought and scratchpad entries have a per-entry size ceiling", async t => {
  const io = stubVfs(t);
  const originalThoughtQueue = ThoughtLogger._thoughtQueue;
  const originalScratchpadQueue = ThoughtLogger._scratchpadQueue;
  ThoughtLogger._thoughtQueue = Promise.resolve();
  ThoughtLogger._scratchpadQueue = Promise.resolve();
  t.after(() => {
    ThoughtLogger._thoughtQueue = originalThoughtQueue;
    ThoughtLogger._scratchpadQueue = originalScratchpadQueue;
  });

  await ThoughtLogger.appendThought("T".repeat(5000), "SIZE_TEST");
  await ThoughtLogger.appendScratchpad("S".repeat(5000));

  const thoughtLine = io.files.get(ThoughtLogger.LOG_PATH).content.trim();
  const scratchLine = io.files.get(ThoughtLogger.SCRATCHPAD_PATH).content.trim();
  assert.ok(thoughtLine.endsWith("[truncated]"));
  assert.ok(scratchLine.endsWith("[truncated]"));

  const thoughtText = thoughtLine.replace(/^\[[^\]]+\] \[[^\]]+\] /, "");
  const scratchText = scratchLine.replace(/^\[[^\]]+\] /, "");
  assert.equal(thoughtText.length, ThoughtLogger.MAX_THOUGHT_CHARS);
  assert.equal(scratchText.length, ThoughtLogger.MAX_SCRATCHPAD_CHARS);
});

test("unified thought log remains bounded by its FIFO entry count", async t => {
  const io = stubVfs(t);
  const originalThoughtQueue = ThoughtLogger._thoughtQueue;
  ThoughtLogger._thoughtQueue = Promise.resolve();
  t.after(() => {
    ThoughtLogger._thoughtQueue = originalThoughtQueue;
  });

  for (let index = 0; index < ThoughtLogger.MAX_THOUGHTS + 5; index++) {
    await ThoughtLogger.appendThought("bounded entry " + index, "FIFO_TEST");
  }

  const lines = io.files.get(ThoughtLogger.LOG_PATH).content.split("\n").filter(Boolean);
  assert.equal(lines.length, ThoughtLogger.MAX_THOUGHTS);
  assert.match(lines[0], /bounded entry 5$/);
  assert.match(lines.at(-1), /bounded entry 1004$/);
});
