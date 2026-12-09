import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { BM25RerankingEngine } from "../src/cognition/BM25RerankingEngine.js";
import { LSHIndex, SDR } from "../src/structs.js";
import { ToolForge } from "../src/ToolForge.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const toolForgePath = path.resolve(here, "../src/ToolForge.js");
const toolForgeSource = await readFile(toolForgePath, "utf8");

let passed = 0;
function gate(name, check) {
  check();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

function buildIndex(rows) {
  const index = new BM25RerankingEngine(null, { k1: 1.2, b: 0.75 });
  for (const [id, text] of rows) index.addDocument(id, text);
  return index;
}

function assertClose(actual, expected, label) {
  assert.ok(
    Number.isFinite(actual) && Number.isFinite(expected) &&
      Math.abs(actual - expected) < 1e-12,
    `${label}: expected ${expected}, received ${actual}`
  );
}

function assertQueryMatchesFreshIndex(index, rows, query, label) {
  const fresh = buildIndex(rows);
  try {
    const actualHits = index.queryBM25(query, 50)
      .map(hit => [hit.docId, hit.score])
      .sort((a, b) => a[0].localeCompare(b[0]));
    const expectedHits = fresh.queryBM25(query, 50)
      .map(hit => [hit.docId, hit.score])
      .sort((a, b) => a[0].localeCompare(b[0]));
    assert.equal(actualHits.length, expectedHits.length, `${label}: hit count`);
    for (let i = 0; i < actualHits.length; i++) {
      assert.equal(actualHits[i][0], expectedHits[i][0], `${label}: document id at ${i}`);
      assertClose(actualHits[i][1], expectedHits[i][1], `${label}: score for ${actualHits[i][0]}`);
    }
  } finally {
    fresh.destroy();
  }
}

const twoDocs = [
  ["doc-a", "alpha shared"],
  ["doc-b", "beta shared"]
];
const threeDocs = [...twoDocs, ["doc-c", "gamma unrelated"]];

gate("adding an unrelated document invalidates cached IDF for existing terms", () => {
  const index = buildIndex(twoDocs);
  try {
    const before = index.computeIDF("alpha");
    index.queryBM25("alpha shared", 10); // warm both cached IDF entries
    index.addDocument("doc-c", "gamma unrelated");
    const fresh = buildIndex(threeDocs);
    try {
      const expected = fresh.computeIDF("alpha");
      assert.ok(expected > before, "the larger corpus must increase this term's RSJ-IDF");
      assertClose(index.computeIDF("alpha"), expected, "IDF after add");
      assertQueryMatchesFreshIndex(index, threeDocs, "alpha shared", "query after add");
    } finally {
      fresh.destroy();
    }
  } finally {
    index.destroy();
  }
});

gate("removing an unrelated document invalidates cached IDF for existing terms", () => {
  const index = buildIndex(threeDocs);
  try {
    const before = index.computeIDF("alpha");
    index.queryBM25("alpha shared", 10);
    assert.ok(before > 0);
    assert.equal(index.removeDocument("doc-c"), true);
    const fresh = buildIndex(twoDocs);
    try {
      const expected = fresh.computeIDF("alpha");
      assert.ok(expected < before, "the smaller corpus must reduce this term's RSJ-IDF");
      assertClose(index.computeIDF("alpha"), expected, "IDF after remove");
      assertQueryMatchesFreshIndex(index, twoDocs, "alpha shared", "query after remove");
    } finally {
      fresh.destroy();
    }
  } finally {
    index.destroy();
  }
});

gate("replacing an indexed document keeps scores equal to a fresh rebuild", () => {
  const rows = [
    ["doc-a", "alpha shared"],
    ["doc-b", "beta shared"]
  ];
  const replacementRows = [
    ["doc-a", "alpha shared"],
    ["doc-b", "beta replacement contains extra words"]
  ];
  const index = buildIndex(rows);
  try {
    index.queryBM25("alpha beta shared", 10);
    index.addDocument("doc-b", "beta replacement contains extra words");
    assertQueryMatchesFreshIndex(
      index,
      replacementRows,
      "alpha beta shared replacement",
      "query after document replacement"
    );
  } finally {
    index.destroy();
  }
});

gate("tool deprecation removes the tool from both retrieval indexes", () => {
  const helperStart = toolForgeSource.indexOf("  _removeToolFromIndexes(");
  const helperEnd = toolForgeSource.indexOf("  _ensureToolSearchIndex(", helperStart);
  assert.notEqual(helperStart, -1, "shared index-removal helper exists");
  assert.notEqual(helperEnd, -1, "shared index-removal helper end exists");
  const helper = toolForgeSource.slice(helperStart, helperEnd);
  assert.match(helper, /this\\.registry\\.delete\\(name\\)/, "helper deletes the registry entry");
  assert.match(helper, /this\\.toolIndex\\.remove\\(name, sdr\\)/, "helper evicts the LSH candidate");
  assert.match(helper, /this\\._toolSearchIndexDirty\\s*=\\s*true/, "helper invalidates BM25 profiles");

  const ciStart = toolForgeSource.indexOf("  startCILoop(interval = 60000) {");
  const ciEnd = toolForgeSource.indexOf("  async evolveTools()", ciStart);
  const ciLoop = toolForgeSource.slice(ciStart, ciEnd);
  assert.match(ciLoop, /this\\._removeToolFromIndexes\\(name, tool\\)/, "CI deprecation uses shared removal");
});
gate("removing a tool evicts its legacy LSH candidate and BM25 profile", () => {
  const description = "temporary validation tool for exact LSH removal";
  const index = new LSHIndex(4, 10);
  const indexed = SDR.simHash(description);
  try {
    index.insert("temporary-tool", indexed);
  } finally {
    SDR.release(indexed);
  }

  const beforeQuery = SDR.simHash(description);
  let before;
  try {
    before = index.query(beforeQuery, 10);
  } finally {
    SDR.release(beforeQuery);
  }
  assert.ok(before.includes("temporary-tool"), "the candidate must be indexed before removal");

  const tool = { desc: description, custom: true };
  const context = {
    registry: new Map([["temporary-tool", tool]]),
    toolIndex: index,
    _toolSearchIndexDirty: false
  };
  assert.equal(ToolForge._removeToolFromIndexes.call(context, "temporary-tool", tool), true);
  assert.equal(context.registry.has("temporary-tool"), false);
  assert.equal(context._toolSearchIndexDirty, true);

  const afterQuery = SDR.simHash(description);
  let after;
  try {
    after = index.query(afterQuery, 10);
  } finally {
    SDR.release(afterQuery);
  }
  assert.equal(after.includes("temporary-tool"), false, "removed tool must not remain in LSH candidates");
});

gate("temporary SDRs are released after LSH insertion", () => {
  const start = toolForgeSource.indexOf("  _updateToolIndex(name, desc) {");
  const end = toolForgeSource.indexOf("  _removeToolFromIndexes(", start);
  assert.notEqual(start, -1, "_updateToolIndex exists");
  assert.notEqual(end, -1, "_removeToolFromIndexes follows it");
  const updateMethod = toolForgeSource.slice(start, end);
  assert.match(updateMethod, /try\s*\{[\s\S]*?this\.toolIndex\.insert\(name, sdr\);[\s\S]*?finally\s*\{\s*SDR\.release\(sdr\);\s*\}/);
});

process.stdout.write(`
${passed}/6 BM25 index-mutation regression gates passed.
`);
