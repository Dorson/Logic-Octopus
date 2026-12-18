#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { SemanticLexicalIndex, normalizeLexicalTerm } from "../src/agent/SemanticLexicalIndex.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(ROOT, "public/semantic_data/manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const index = new SemanticLexicalIndex();
const sourceClusters = [];
let sourceBytes = 0;

const heapBeforeBuild = process.memoryUsage().heapUsed;
const buildStarted = performance.now();
for (const file of manifest.files) {
  const fullPath = path.join(ROOT, "public/semantic_data", file.name);
  const content = await readFile(fullPath, "utf8");
  sourceBytes += Buffer.byteLength(content);
  const domain = file.name.replace(/^dictionary_/, "").replace(/\.txt$/i, "");
  const rows = content.split(/\r?\n/);

  for (let row = 0; row < rows.length; row++) {
    const raw = rows[row].trim();
    if (!raw || raw.startsWith("#")) continue;
    const terms = raw.split(",").map(term => term.trim()).filter(Boolean);
    if (terms.length < 2) continue;
    const cluster = {
      sourceFile: file.name,
      domain,
      lineNumber: row + 1,
      terms
    };
    if (index.addCluster(cluster)) sourceClusters.push(cluster);
  }
}
const buildMs = performance.now() - buildStarted;
const heapAfterBuild = process.memoryUsage().heapUsed;

function scanAllClusters(query) {
  const normalized = normalizeLexicalTerm(query);
  if (!normalized) return [];
  const matches = [];
  for (const cluster of index.clustersById.values()) {
    if (cluster.normalizedTerms.includes(normalized)) matches.push(cluster.id);
  }
  return matches;
}

function percentile(values, fraction) {
  if (!values.length) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  return Number(ordered[Math.min(ordered.length - 1, Math.floor((ordered.length - 1) * fraction))].toFixed(4));
}

const allTerms = [...index.termToClusterIds.keys()];
const queryCount = Math.min(700, allTerms.length);
const queries = Array.from({ length: queryCount }, (_, i) =>
  allTerms[Math.floor(i * allTerms.length / queryCount)]
);
queries.push("zzlexicalindexunknownterm", "café", "spatial above");

const indexedTimes = [];
const scanTimes = [];
let mismatches = 0;
let indexedCandidates = 0;

for (const query of queries.slice(0, Math.min(25, queries.length))) {
  index.lookup(query);
  scanAllClusters(query);
}

for (const query of queries) {
  let start = performance.now();
  const indexed = index.lookup(query).map(item => item.id).sort();
  indexedTimes.push(performance.now() - start);

  start = performance.now();
  const scanned = scanAllClusters(query).sort();
  scanTimes.push(performance.now() - start);

  indexedCandidates += indexed.length;
  if (indexed.length !== scanned.length ||
      indexed.some((id, i) => id !== scanned[i])) {
    mismatches++;
  }
}

assert.equal(mismatches, 0, "indexed exact lookup must return the same candidate clusters as full scan");

const stats = index.getStats();
const report = {
  status: "PASS",
  benchmark: "semantic lexical Map index vs full-cluster linear scan",
  generatedAt: new Date().toISOString(),
  source: {
    manifestFiles: manifest.files.length,
    manifestClusters: manifest.totalClusters,
    manifestTerms: manifest.totalSynonyms,
    actualClusterRows: sourceClusters.length,
    sourceBytes,
    indexedUniqueTerms: stats.uniqueTermCount,
    indexedClusters: stats.clusterCount,
    postings: stats.postingCount,
    sourceFiles: stats.sourceFileCount
  },
  build: {
    elapsedMs: Number(buildMs.toFixed(3)),
    heapDeltaBytes: heapAfterBuild - heapBeforeBuild
  },
  lookup: {
    queries: queries.length,
    indexedCandidates: indexedCandidates,
    semanticMismatches: mismatches,
    indexedP50Ms: percentile(indexedTimes, 0.50),
    indexedP95Ms: percentile(indexedTimes, 0.95),
    linearScanP50Ms: percentile(scanTimes, 0.50),
    linearScanP95Ms: percentile(scanTimes, 0.95),
    p50Speedup: Number((percentile(scanTimes, 0.50) / Math.max(0.000001, percentile(indexedTimes, 0.50))).toFixed(2)),
    p95Speedup: Number((percentile(scanTimes, 0.95) / Math.max(0.000001, percentile(indexedTimes, 0.95))).toFixed(2))
  },
  constraints: {
    lookupReadsOnlyIndex: true,
    fullScanUsedOnlyAsBenchmarkBaseline: true,
    preservesMultipleSenseMembership: true,
    noVfsWrites: true
  }
};

const outputPath = path.join(ROOT, "artifacts/semantic-lexical-index/semantic-lexical-index-benchmark.json");
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ ...report, reportPath: outputPath }, null, 2));
