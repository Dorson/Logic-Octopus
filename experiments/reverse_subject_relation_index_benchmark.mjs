import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const originalSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = originalSetInterval(...args);
  handle?.unref?.();
  return handle;
};
const OriginalMessageChannel = globalThis.MessageChannel;
if (typeof OriginalMessageChannel === "function") {
  globalThis.MessageChannel = class UnreffedMessageChannel extends OriginalMessageChannel {
    constructor() {
      super();
      this.port1?.unref?.();
      this.port2?.unref?.();
    }
  };
}

const [
  { KnowledgeManager },
  { CompositionalQAEngine },
  { BitwiseGrammarClassifier },
  { GraphManager },
  { DialogueManager }
] = await Promise.all([
  import("../src/agent/KnowledgeManager.js"),
  import("../src/cognition/CompositionalQAEngine.js"),
  import("../src/cognition/BitwiseGrammarClassifier.js"),
  import("../src/memory/GraphManager.js"),
  import("../src/cognition/DialogueManager.js")
]);
const { ReadOnlyReverseSubjectIndex, answerWithFullScan } =
  await import("./reverse_subject_relation_index.mjs");

const nodeCount = Math.max(1000, Math.min(
  Number(process.env.REVERSE_SUBJECT_BENCH_NODES) || 12000,
  100000
));
const samples = Math.max(15, Math.min(
  Number(process.env.REVERSE_SUBJECT_BENCH_SAMPLES) || 41,
  201
));
const question = "What measures pressure?";

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function summarize(values) {
  return {
    p50Ms: Number(percentile(values, 0.50).toFixed(4)),
    p95Ms: Number(percentile(values, 0.95).toFixed(4)),
    meanMs: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4))
  };
}

const classifier = new BitwiseGrammarClassifier();
const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
const agent = {
  graph,
  grammarClassifier: classifier,
  workingMemory: { nodes: new Map(), buffer: [] }
};
agent.qaEngine = new CompositionalQAEngine(agent, undefined, classifier);
agent.dialogue = new DialogueManager(agent);
agent.knowledge = new KnowledgeManager(agent);

try {
  const pressure = graph.add("pressure", 0.9);
  const temperature = graph.add("temperature", 0.9);
  const voltage = graph.add("voltage", 0.9);

  // The graph deliberately inserts many irrelevant typed relations before the
  // single matching subject, exposing insertion-order scan cost without using
  // an unrealistically high-degree node.
  for (let i = 0; i < nodeCount; i++) {
    const subject = `synthetic subject ${String(i).padStart(6, "0")}`;
    const matching = i === nodeCount - 1;
    const id = `synthetic-node-${i}`;
    graph.nodes.set(id, {
      id,
      lbl: subject,
      blf: 0.5,
      act: 0.1,
      oIds: [pressure.id, temperature.id, voltage.id],
      oNames: ["pressure", "temperature", "voltage"],
      oRels: [
        matching ? "measures" : "associated_with",
        "causes",
        "part_of"
      ]
    });
  }
  graph.version++;

  const index = new ReadOnlyReverseSubjectIndex(graph);
  const oracle = answerWithFullScan(agent.knowledge, question);
  const indexed = index.answerQuestion(agent.knowledge, question);
  assert.deepEqual(indexed.result, oracle, "Indexed result must be byte-for-byte semantically identical.");
  assert.equal(indexed.strategy, "INDEXED_CANDIDATES");
  assert.equal(indexed.candidateCount, 1);
  assert.equal(indexed.visitedNodes, 1);

  // Warm both paths equally before measuring.
  for (let i = 0; i < 7; i++) {
    answerWithFullScan(agent.knowledge, question);
    index.answerQuestion(agent.knowledge, question);
  }

  const fullScanTimes = [];
  const indexedTimes = [];
  let lastIndexed = indexed;
  for (let i = 0; i < samples; i++) {
    let start = performance.now();
    const full = answerWithFullScan(agent.knowledge, question);
    fullScanTimes.push(performance.now() - start);

    start = performance.now();
    lastIndexed = index.answerQuestion(agent.knowledge, question);
    indexedTimes.push(performance.now() - start);
    assert.deepEqual(lastIndexed.result, full, `A/B output mismatch on sample ${i}`);
  }

  const fullScan = summarize(fullScanTimes);
  const indexedQuery = summarize(indexedTimes);
  const savedP50Ms = fullScan.p50Ms - indexedQuery.p50Ms;
  const buildMs = Number(index.builtAtMs.toFixed(4));
  const breakEvenQueries = savedP50Ms > 0
    ? Math.ceil(buildMs / savedP50Ms)
    : null;

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Read-only reverse-subject index compared with KnowledgeManager.answerQuestionFromMemory full-scan oracle. Synthetic graph inserts one matching subject last and many irrelevant typed relation edges before it.",
    graph: {
      nodes: graph.nodes.size,
      indexedEdges: index.builtEdgeCount,
      targetSubjects: 1,
      nodeVisitsFullScan: graph.nodes.size,
      nodeVisitsIndexed: lastIndexed.visitedNodes,
      indexCandidates: lastIndexed.candidateCount
    },
    timing: {
      samples,
      indexBuildMs: buildMs,
      fullScan,
      indexedQuery,
      p50Speedup: indexedQuery.p50Ms > 0
        ? Number((fullScan.p50Ms / indexedQuery.p50Ms).toFixed(2))
        : null,
      p50SavedMs: Number(savedP50Ms.toFixed(4)),
      buildBreakEvenQueries: breakEvenQueries
    },
    correctness: {
      exactParityAllSamples: true,
      indexedStrategy: lastIndexed.strategy,
      indexedResult: lastIndexed.result,
      fullScanResult: oracle
    },
    freshness: index.stats().freshness
  };

  const output = process.env.REVERSE_SUBJECT_BENCH_OUT;
  if (output) {
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2));
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  agent.dialogue.destroy();
  graph.destroy?.();
}
