import test from "node:test";
import assert from "node:assert/strict";
import { SemanticLexicalIndex, normalizeLexicalTerm } from "../src/agent/SemanticLexicalIndex.js";
import { SemanticDataLoader } from "../src/agent/SemanticDataLoader.js";
import { FocusedThoughtChainEngine } from "../src/engine/FocusedThoughtChainEngine.js";
import { VFS } from "../src/vfs.js";

function stubLexicalVfs(t, initial = {}) {
  const originals = {
    read: VFS.read,
    write: VFS.write,
    save: VFS.save,
    dirtySet: VFS._dirtySet
  };
  const files = new Map(Object.entries(initial));
  const reads = [];
  const writes = [];
  VFS._dirtySet = new Set();
  VFS.read = async path => {
    reads.push(path);
    return files.get(path) ?? null;
  };
  VFS.write = async (path, content) => {
    files.set(path, content);
    writes.push(path);
    VFS._dirtySet.add(path);
    return true;
  };
  VFS.save = async () => {
    VFS._dirtySet.clear();
    return true;
  };
  t.after(() => {
    VFS.read = originals.read;
    VFS.write = originals.write;
    VFS.save = originals.save;
    VFS._dirtySet = originals.dirtySet;
  });
  return { files, reads, writes };
}


test("normalization is Unicode-aware and unifies punctuation and compound separators", () => {
  assert.equal(normalizeLexicalTerm("  CAFÉ  "), "café");
  assert.equal(normalizeLexicalTerm("cafe\u0301"), "café");
  assert.equal(normalizeLexicalTerm("spatial_above"), "spatial above");
  assert.equal(normalizeLexicalTerm("spatial-above"), "spatial above");
  assert.equal(normalizeLexicalTerm("spatial above"), "spatial above");
  assert.equal(normalizeLexicalTerm("co-operate"), "co operate");
  assert.equal(normalizeLexicalTerm(null), "");
  assert.equal(normalizeLexicalTerm("   "), "");
});

test("one word preserves multiple cluster and domain memberships", () => {
  const index = new SemanticLexicalIndex();
  assert.equal(index.addCluster({
    sourceFile: "dictionary_physics.txt",
    domain: "physics",
    lineNumber: 8,
    terms: ["charge", "electrical load", "electric property"]
  }), true);
  assert.equal(index.addCluster({
    sourceFile: "dictionary_law_governance.txt",
    domain: "law governance",
    lineNumber: 12,
    terms: ["charge", "accusation", "legal obligation"]
  }), true);

  const candidates = index.lookup("CHARGE");
  assert.equal(candidates.length, 2);
  assert.deepEqual(new Set(candidates.map(item => item.domain)), new Set(["physics", "law governance"]));
  assert.deepEqual(new Set(candidates.map(item => item.headword)), new Set(["charge"]));
  assert.equal(index.termCount >= 5, true);
  assert.equal(index.clusterCount, 2);
});

test("domain and local context rank only the exact word's candidate clusters", () => {
  const index = new SemanticLexicalIndex();
  index.addCluster({
    sourceFile: "dictionary_physics.txt",
    domain: "physics",
    lineNumber: 1,
    terms: ["charge", "electrical load", "electric property"]
  });
  index.addCluster({
    sourceFile: "dictionary_law_governance.txt",
    domain: "law governance",
    lineNumber: 2,
    terms: ["charge", "accusation", "legal obligation"]
  });

  const lawCandidates = index.lookup("charge", {
    domain: "law_governance",
    context: "court legal case"
  });
  assert.equal(lawCandidates.length, 2);
  assert.equal(lawCandidates[0].domain, "law governance");
  assert.equal(lawCandidates[0].domainMatch, true);
  assert.equal(lawCandidates[0].contextOverlap > lawCandidates[1].contextOverlap, true);

  const limited = index.lookup("charge", { limit: 1 });
  assert.equal(limited.length, 1);
  assert.equal(limited[0].matchedTerm, "charge");
});

test("normalization deduplicates aliases within one source cluster", () => {
  const index = new SemanticLexicalIndex();
  index.addCluster({
    sourceFile: "dictionary_spatial.txt",
    domain: "spatial",
    lineNumber: 4,
    terms: ["spatial_above", "spatial-above", "above"]
  });

  assert.equal(index.clusterCount, 1);
  assert.equal(index.lookup("spatial above").length, 1);
  assert.equal(index.lookup("spatial-above").length, 1);
  assert.equal(index.lookup("above").length, 1);
});

test("source line replacement removes stale aliases and updates provenance", () => {
  const index = new SemanticLexicalIndex();
  index.addCluster({
    sourceFile: "dictionary_core.txt",
    domain: "core",
    lineNumber: 4,
    terms: ["bright", "smart", "clever"]
  });
  index.addCluster({
    sourceFile: "dictionary_core.txt",
    domain: "core",
    lineNumber: 5,
    terms: ["calm", "tranquil", "serene"]
  });

  assert.equal(index.addCluster({
    sourceFile: "dictionary_core.txt",
    domain: "core",
    lineNumber: 4,
    terms: ["bright", "radiant", "luminous"]
  }), true);

  assert.equal(index.lookup("smart").length, 0);
  assert.equal(index.lookup("radiant").length, 1);
  assert.equal(index.clusterCount, 2);
  assert.equal(index.getStats().sourceFileCount, 1);

  assert.equal(index.clearSource("dictionary_core.txt"), 2);
  assert.equal(index.clusterCount, 0);
  assert.equal(index.termCount, 0);
  assert.equal(index.clearSource("dictionary_core.txt"), 0);
});

test("serialized lexical index restores only for the matching manifest version", () => {
  const source = new SemanticLexicalIndex();
  source.addCluster({
    sourceFile: "dictionary_physics.txt",
    domain: "physics",
    lineNumber: 14,
    terms: ["charge", "electrical flow", "electric property"]
  });
  source.addCluster({
    sourceFile: "dictionary_law_governance.txt",
    domain: "law governance",
    lineNumber: 22,
    terms: ["charge", "accusation", "legal obligation"]
  });

  const matchingManifestKey = JSON.stringify([
    ["dictionary_law_governance.txt", 1, 120, 10],
    ["dictionary_physics.txt", 1, 120, 10]
  ]);
  const serialized = source.serialize(matchingManifestKey);
  const restored = new SemanticLexicalIndex();
  assert.equal(restored.loadSerialized(serialized, matchingManifestKey), true);
  assert.deepEqual(restored.lookup("charge").map(item => item.id).sort(),
    source.lookup("charge").map(item => item.id).sort());
  assert.equal(restored.getStats().clusterCount, 2);

  const incompletePayload = JSON.parse(serialized);
  incompletePayload.sourceFiles.pop();
  assert.equal(new SemanticLexicalIndex().loadSerialized(
    JSON.stringify(incompletePayload),
    matchingManifestKey
  ), false, "a cache missing one manifest source must be rejected");

  const mismatch = new SemanticLexicalIndex();
  mismatch.addCluster({
    sourceFile: "dictionary_core.txt",
    domain: "core",
    lineNumber: 1,
    terms: ["existing", "retained"]
  });
  const differentManifestKey = JSON.stringify([
    ["dictionary_law_governance.txt", 1, 120, 10],
    ["dictionary_physics.txt", 1, 121, 10]
  ]);
  assert.equal(mismatch.loadSerialized(serialized, differentManifestKey), false);
  assert.equal(mismatch.lookup("existing").length, 1, "failed restore must not replace the live index");
  assert.equal(mismatch.lookup("charge").length, 0);
});

test("serialized lexical index rejects malformed, oversized and structurally invalid snapshots", () => {
  const index = new SemanticLexicalIndex();
  assert.equal(index.loadSerialized("{malformed", "manifest-v1"), false);
  assert.equal(index.loadSerialized("x".repeat(5 * 1024 * 1024 + 1), "manifest-v1"), false);
  assert.equal(index.loadSerialized(JSON.stringify({
    schemaVersion: 2,
    manifestKey: "manifest-v1",
    sourceFiles: [],
    clusters: []
  }), "manifest-v1"), false);
  assert.equal(index.loadSerialized(JSON.stringify({
    schemaVersion: 1,
    manifestKey: "manifest-v1",
    clusters: [{ sourceFile: "", lineNumber: 0, terms: ["one", "two"] }]
  }), "manifest-v1"), false);
  assert.equal(index.clusterCount, 0);
});

test("invalid clusters and unknown words fail closed without corrupting the index", () => {
  const index = new SemanticLexicalIndex();
  assert.equal(index.addCluster({ sourceFile: "", lineNumber: 1, terms: ["one", "two"] }), false);
  assert.equal(index.addCluster({ sourceFile: "dictionary_x.txt", lineNumber: 0, terms: ["one", "two"] }), false);
  assert.equal(index.addCluster({ sourceFile: "dictionary_x.txt", lineNumber: 1, terms: ["one"] }), false);
  assert.deepEqual(index.lookup("unseen word"), []);
  assert.equal(index.clusterCount, 0);
});

test("repeated exact lookups do not write to the VFS", async t => {
  const index = new SemanticLexicalIndex();
  index.addCluster({
    sourceFile: "dictionary_cognitive_science.txt",
    domain: "cognitive science",
    lineNumber: 1,
    terms: ["memory", "retention", "recall", "learning"]
  });

  const originalWrite = VFS.write;
  let writes = 0;
  VFS.write = async (...args) => {
    writes++;
    return originalWrite.apply(VFS, args);
  };
  t.after(() => {
    VFS.write = originalWrite;
  });

  for (let i = 0; i < 2000; i++) {
    assert.equal(index.lookup("memory")[0]?.headword, "memory");
  }
  assert.equal(writes, 0);
});

test("SemanticDataLoader rebuilds its RAM index without re-ingesting persisted graph data", async t => {
  const vfs = stubLexicalVfs(t);
  const fileName = "dictionary_core.txt";
  const contents = [
    "# core dictionary",
    "happy,pleased,glad,joyful",
    "",
    "# second cluster",
    "bright,intelligent,clever,smart"
  ].join("\n");
  const metadata = [{
    name: fileName,
    linesCount: 2,
    sizeBytes: contents.length,
    mtimeMs: 100
  }];
  const persistedState = {
    [fileName]: {
      linesCount: 2,
      sizeBytes: contents.length,
      mtimeMs: 100,
      lastLoadedAt: 123
    }
  };
  const graphCalls = [];
  const graph = { nodes: { size: 500 } };
  const agent = { graph };
  const loader = new SemanticDataLoader(agent);
  loader.fetchManifest = async () => metadata;
  loader.fetchFileContent = async item => item.name === fileName ? contents : null;
  loader.getLoadedState = () => ({ ...persistedState });
  loader.saveLoadedState = state => {
    for (const [key, value] of Object.entries(state)) persistedState[key] = value;
  };
  loader.processCluster = words => {
    graphCalls.push([...words]);
    graph.nodes.size += words.length;
  };
  loader.yieldControl = async () => {};

  await loader.loadAll();

  assert.equal(graphCalls.length, 0, "persisted graph clusters must not be ingested a second time");
  assert.equal(loader.lookupWord("HAPPY").length, 1);
  assert.equal(loader.lookupWord("smart")[0]?.sourceFile, fileName);
  assert.equal(loader.lookupWord("happy")[0]?.lineNumber, 2);
  assert.equal(loader.lookupWord("smart")[0]?.lineNumber, 5);
  assert.equal(loader.getLexicalIndexStats().clusterCount, 2);
  assert.ok(vfs.files.has("/memory/semantic_lexical_index.json"));
  assert.equal(vfs.writes.filter(path => path === "/memory/semantic_lexical_index.json").length, 1);
});

test("version-matched VFS dictionary cache restores without refetching source dictionaries", async t => {
  const vfs = stubLexicalVfs(t);
  const fileName = "dictionary_core.txt";
  const contents = [
    "happy,pleased,glad,joyful",
    "bright,intelligent,clever,smart"
  ].join("\n");
  const metadata = [{
    name: fileName,
    linesCount: 2,
    sizeBytes: contents.length,
    mtimeMs: 100
  }];
  const persistedState = {};

  const firstAgent = { graph: { nodes: { size: 0 } } };
  const firstLoader = new SemanticDataLoader(firstAgent);
  firstLoader.fetchManifest = async () => metadata;
  firstLoader.fetchFileContent = async () => contents;
  firstLoader.getLoadedState = () => ({ ...persistedState });
  firstLoader.saveLoadedState = state => {
    for (const [key, value] of Object.entries(state)) persistedState[key] = value;
  };
  firstLoader.processCluster = () => {};
  firstLoader.yieldControl = async () => {};

  await firstLoader.loadAll();
  const cachedFile = vfs.files.get("/memory/semantic_lexical_index.json");
  assert.ok(cachedFile, "first load should persist one combined dictionary file");
  assert.equal(vfs.writes.filter(path => path === "/memory/semantic_lexical_index.json").length, 1);
  assert.equal(firstLoader.lookupWord("happy").length, 1);

  const readsBeforeSecondBoot = vfs.reads.length;
  const writesBeforeSecondBoot = vfs.writes.length;
  let sourceFetchCount = 0;
  let graphIngestions = 0;
  const secondAgent = { graph: { nodes: { size: 500 } } };
  const secondLoader = new SemanticDataLoader(secondAgent);
  secondLoader.fetchManifest = async () => metadata;
  secondLoader.fetchFileContent = async () => {
    sourceFetchCount++;
    throw new Error("raw dictionary sources should not be fetched when the cache version matches");
  };
  secondLoader.getLoadedState = () => ({ ...persistedState });
  secondLoader.saveLoadedState = state => {
    for (const [key, value] of Object.entries(state)) persistedState[key] = value;
  };
  secondLoader.processCluster = () => {
    graphIngestions++;
  };
  secondLoader.yieldControl = async () => {};

  await secondLoader.loadAll();

  assert.equal(sourceFetchCount, 0);
  assert.equal(graphIngestions, 0);
  assert.equal(secondLoader.lookupWord("HAPPY").length, 1);
  assert.equal(secondLoader.lookupWord("smart")[0]?.sourceFile, fileName);
  assert.equal(secondLoader.lexicalIndexManifestKey, firstLoader.lexicalIndexManifestKey);
  assert.equal(vfs.reads.length, readsBeforeSecondBoot + 1, "one cache read should restore the complete in-memory index");
  assert.equal(vfs.writes.length, writesBeforeSecondBoot, "a cache hit must not rewrite the dictionary file");
});

test("manifest changes invalidate the single-file dictionary cache and rebuild it", async t => {
  const staleCache = new SemanticLexicalIndex();
  staleCache.addCluster({
    sourceFile: "dictionary_core.txt",
    domain: "core",
    lineNumber: 1,
    terms: ["oldterm", "stale alias"]
  });
  const vfs = stubLexicalVfs(t, {
    "/memory/semantic_lexical_index.json": staleCache.serialize(JSON.stringify([["dictionary_core.txt", 1, 100, 100]]))
  });
  const fileName = "dictionary_core.txt";
  const contents = "newterm,current alias,updated meaning";
  const metadata = [{
    name: fileName,
    linesCount: 1,
    sizeBytes: contents.length,
    mtimeMs: 200
  }];
  const loader = new SemanticDataLoader({ graph: { nodes: { size: 500 } } });
  let sourceFetchCount = 0;
  loader.fetchManifest = async () => metadata;
  loader.fetchFileContent = async () => {
    sourceFetchCount++;
    return contents;
  };
  loader.getLoadedState = () => ({
    [fileName]: { linesCount: 1, sizeBytes: contents.length, mtimeMs: 200 }
  });
  loader.saveLoadedState = () => {};
  loader.processCluster = () => {};
  loader.yieldControl = async () => {};

  await loader.loadAll();

  assert.equal(sourceFetchCount, 1);
  assert.equal(loader.lookupWord("oldterm").length, 0);
  assert.equal(loader.lookupWord("newterm").length, 1);
  const cached = JSON.parse(vfs.files.get("/memory/semantic_lexical_index.json"));
  assert.equal(cached.manifestKey, loader.lexicalIndexManifestKey);
  assert.equal(vfs.writes.filter(path => path === "/memory/semantic_lexical_index.json").length, 1);
});

test("SemanticDataLoader incrementally indexes appended clusters and rebuilds edited sources", async t => {
  const vfs = stubLexicalVfs(t);
  const fileName = "dictionary_core.txt";
  let contents = [
    "happy,pleased,glad,joyful",
    "bright,intelligent,clever,smart"
  ].join("\n");
  let metadata = [{
    name: fileName,
    linesCount: 2,
    sizeBytes: contents.length,
    mtimeMs: 100
  }];
  const persistedState = {};
  const graphCalls = [];
  const graph = { nodes: { size: 0 } };
  const agent = { graph };
  const loader = new SemanticDataLoader(agent);
  loader.fetchManifest = async () => metadata;
  loader.fetchFileContent = async () => contents;
  loader.getLoadedState = () => ({ ...persistedState });
  loader.saveLoadedState = state => {
    for (const [key, value] of Object.entries(state)) persistedState[key] = value;
  };
  loader.processCluster = words => graphCalls.push([...words]);
  loader.yieldControl = async () => {};

  await loader.loadAll();
  assert.equal(graphCalls.length, 2);
  assert.equal(loader.lookupWord("smart").length, 1);

  contents += "\ncalm,tranquil,serene,peaceful";
  metadata = [{
    name: fileName,
    linesCount: 3,
    sizeBytes: contents.length,
    mtimeMs: 200
  }];
  await loader.loadAll();
  assert.equal(graphCalls.length, 3, "only the newly appended graph cluster should be ingested");
  assert.equal(loader.lookupWord("peaceful").length, 1);
  assert.equal(loader.lookupWord("happy").length, 1);
  assert.equal(loader.getLexicalIndexStats().clusterCount, 3);

  contents = [
    "happy,pleased,glad,joyful",
    "bright,shining,radiant,luminous",
    "calm,tranquil,serene,peaceful"
  ].join("\n");
  metadata = [{
    name: fileName,
    linesCount: 3,
    sizeBytes: contents.length,
    mtimeMs: 300
  }];
  await loader.loadAll();

  assert.equal(loader.lookupWord("intelligent").length, 0, "removed aliases must not survive a source replacement");
  assert.equal(loader.lookupWord("radiant").length, 1);
  assert.equal(loader.getLexicalIndexStats().clusterCount, 3);
  assert.ok(vfs.files.has("/memory/semantic_lexical_index.json"));
  const cached = JSON.parse(vfs.files.get("/memory/semantic_lexical_index.json"));
  assert.equal(cached.manifestKey, loader.lexicalIndexManifestKey);
});


test("fresh loader with persisted graph state indexes the old prefix and appended suffix", async t => {
  const vfs = stubLexicalVfs(t);
  const fileName = "dictionary_core.txt";
  const previousContents = [
    "happy,pleased,glad,joyful",
    "bright,intelligent,clever,smart"
  ].join("\n");
  const appendedContents = previousContents + "\ncalm,tranquil,serene,peaceful";
  const savedState = {
    [fileName]: {
      linesCount: 2,
      sizeBytes: previousContents.length,
      mtimeMs: 100,
      lastLoadedAt: 123
    }
  };
  const graphCalls = [];
  const agent = { graph: { nodes: { size: 500 } } };
  const loader = new SemanticDataLoader(agent);
  loader.fetchManifest = async () => [{
    name: fileName,
    linesCount: 3,
    sizeBytes: appendedContents.length,
    mtimeMs: 200
  }];
  loader.fetchFileContent = async () => appendedContents;
  loader.getLoadedState = () => ({ ...savedState });
  loader.saveLoadedState = state => {
    for (const [key, value] of Object.entries(state)) savedState[key] = value;
  };
  loader.processCluster = words => graphCalls.push([...words]);
  loader.yieldControl = async () => {};

  await loader.loadAll();

  assert.equal(loader.lookupWord("happy").length, 1);
  assert.equal(loader.lookupWord("smart").length, 1);
  assert.equal(loader.lookupWord("peaceful").length, 1);
  assert.equal(loader.getLexicalIndexStats().clusterCount, 3);
  assert.equal(graphCalls.length, 1, "only the newly appended graph cluster should be re-ingested");
  assert.deepEqual(graphCalls[0], ["calm", "tranquil", "serene", "peaceful"]);
});


test("forageUnknowns uses ranked lexical candidates without treating them as definitions", async t => {
  const originalRead = VFS.read;
  const originalWrite = VFS.write;
  let vfsWrites = 0;
  let broadGraphScans = 0;
  let graphAdds = 0;

  VFS.read = async () => null;
  VFS.write = async () => {
    vfsWrites++;
    return true;
  };
  t.after(() => {
    VFS.read = originalRead;
    VFS.write = originalWrite;
  });

  const candidateIndex = new SemanticLexicalIndex();
  candidateIndex.addCluster({
    sourceFile: "dictionary_physics.txt",
    domain: "physics",
    lineNumber: 14,
    terms: ["quasiflux", "electrical flow", "charge transfer"]
  });
  candidateIndex.addCluster({
    sourceFile: "dictionary_finance_fintech.txt",
    domain: "finance fintech",
    lineNumber: 22,
    terms: ["quasiflux", "capital movement", "asset transfer"]
  });

  const engine = Object.create(FocusedThoughtChainEngine.prototype);
  engine.learningDesires = [];
  engine._wikiForageCache = new Map();
  engine.agent = {
    _offline: true,
    graph: {
      nodes: {
        get: () => undefined,
        values: () => {
          broadGraphScans++;
          throw new Error("broad graph scan should be bypassed when exact lexical candidates exist");
        }
      },
      add: () => {
        graphAdds++;
        return null;
      }
    },
    semanticDataLoader: {
      lookupWord: (query, options) => candidateIndex.lookup(query, options)
    }
  };

  const [result] = await engine.forageUnknowns([
    { word: "quasiflux" }
  ], "electrical physics context");

  assert.equal(result.resolved, false, "synonym-cluster membership is not a definition");
  assert.equal(result.source, "lexical_dictionary_candidates");
  assert.equal(result.lexicalCandidates.length, 2);
  assert.equal(result.lexicalCandidates[0].domain, "physics");
  assert.match(result.definition, /Frontier concept/);
  assert.equal(broadGraphScans, 0);
  assert.equal(graphAdds, 0, "lexical candidates must not create protected graph facts");
  assert.equal(engine.learningDesires.length, 1);

  const [step] = engine.orderStratifiedChain([], [], [result]);
  assert.match(step.premise, /Lexical candidates \(synonym clusters, not definitions\)/);
  assert.match(step.premise, /physics/);
  assert.match(step.premise, /finance fintech/);
  assert.equal(vfsWrites, 1, "only the existing bounded learning-desire snapshot may be written");
});
