import test from "node:test";
import assert from "node:assert/strict";
import { CompositionalQAEngine } from "../src/cognition/CompositionalQAEngine.js";
import { SDR } from "../src/core/structs.js";

const SUBJECT = "zephyrite gauge";
const EXPECTED = "pressure";
const QUESTION = "What does zephyrite gauge measure?";
const FACT = "The zephyrite gauge measures pressure.";
const DEFAULT_CANDIDATE_LIMIT = 65;
const BENCHMARK_SAMPLES = 5;

function alphaLabel(index) {
  let value = index;
  let label = "";
  do {
    label = String.fromCharCode(97 + (value % 26)) + label;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return `ambient concept ${label}`;
}

function makeFixture(targetRank, totalNodes = 200) {
  if (!Number.isInteger(targetRank) || targetRank <= 0 || targetRank >= totalNodes) {
    throw new RangeError("targetRank must identify a non-subject graph position");
  }
  const entries = [];
  const targetId = `node-${targetRank}`;
  for (let index = 0; index < totalNodes; index += 1) {
    let node;
    if (index === 0) {
      node = {
        id: "subject-node",
        lbl: SUBJECT,
        flags: 0,
        oIds: [targetId],
        oNames: [EXPECTED],
        oRels: ["measures"],
      };
    } else {
      node = {
        id: `node-${index}`,
        lbl: index === targetRank ? EXPECTED : alphaLabel(index),
        flags: 0,
        oIds: [],
        oNames: [],
        oRels: [],
      };
    }
    entries.push([node.id, node]);
  }

  return {
    entries,
    nodes: new Map(entries),
    subjectNode: entries[0][1],
    expectedNode: entries.find(([, node]) => node.lbl === EXPECTED)?.[1] || null,
    targetRank,
  };
}

function isProductionEligibleLabel(label) {
  if (!label || typeof label !== "string") return false;
  const candidate = label.trim();
  if (candidate.length < 3 || candidate.length > 64) return false;
  if (/_/.test(candidate) || /\d$/.test(candidate)) return false;
  if (/^(?:file:|tool:|affordance:|macro_|syn_|bit_|oct_|sentence:|flywheel_|meta_domain|invariant_|octet_forest|concept\s*\(|hash_)/i.test(candidate)) {
    return false;
  }
  if (/^(?:fulfill|fulfills|fulfilled|fulfil|assess|assesses|assessed|nuclear|internal|external|reciprocal|socrates|plato|aristotle|sheldon|allah)$/i.test(candidate)) {
    return false;
  }
  return true;
}

function evenlySpacedLabels(entries, limit) {
  const valid = entries.map(([, node]) => node.lbl).filter(isProductionEligibleLabel);
  if (valid.length <= limit) return valid;
  const selected = [];
  const seen = new Set();
  for (let i = 0; i < limit; i += 1) {
    const index = Math.floor(i * (valid.length - 1) / (limit - 1));
    const label = valid[index];
    if (!seen.has(label)) {
      selected.push(label);
      seen.add(label);
    }
  }
  return selected;
}

function subjectRelationLabels(fixture, relation) {
  const byId = new Map(fixture.entries);
  const targetIds = fixture.subjectNode.oIds || [];
  const relations = fixture.subjectNode.oRels || [];
  return targetIds
    .filter((_, index) => String(relations[index] || "").trim().toLowerCase() === relation.toLowerCase())
    .map(id => byId.get(id)?.lbl)
    .filter(isProductionEligibleLabel);
}

function makeRelationCollisionFixture(targetRank, { duplicateMeasure = false, missingMeasure = false } = {}) {
  const fixture = makeFixture(targetRank);
  const temperatureNode = fixture.entries[1][1];
  temperatureNode.lbl = "temperature";
  fixture.subjectNode.oIds = missingMeasure
    ? ["node-1"]
    : duplicateMeasure
      ? ["node-1", `node-${targetRank}`]
      : ["node-1", `node-${targetRank}`];
  fixture.subjectNode.oNames = missingMeasure
    ? ["temperature"]
    : duplicateMeasure
      ? ["temperature", EXPECTED]
      : ["temperature", EXPECTED];
  fixture.subjectNode.oRels = missingMeasure
    ? ["records"]
    : duplicateMeasure
      ? ["measures", "measures"]
      : ["records", "measures"];
  return fixture;
}

function runProductionQuery(fixture, {
  candidatePool = null,
  useFullGraph = false,
  question = QUESTION,
  fact = FACT,
  expected = EXPECTED,
} = {}) {
  const graphNodes = useFullGraph ? fixture.nodes : new Map();
  const agent = { graph: { nodes: graphNodes } };
  const engine = new CompositionalQAEngine(agent);
  const observedSimHashInputs = [];
  const originalSimHash = SDR.simHash;
  let result;

  SDR.simHash = function observedSimHash(value, ...rest) {
    if (typeof value === "string") observedSimHashInputs.push(value.trim());
    return originalSimHash.call(this, value, ...rest);
  };

  const startedAt = performance.now();
  try {
    result = engine.answerQuestion(question, fact, candidatePool);
  } finally {
    SDR.simHash = originalSimHash;
  }
  const wallTimeMs = performance.now() - startedAt;

  const graphLabels = new Set(fixture.entries.map(([, node]) => node.lbl));
  // The production path hashes three source-fact roles and two query anchors
  // before scoring graph candidates. Exclude those five setup calls so the
  // expected object in the sentence tensor is never mistaken for a candidate.
  const candidateScoringInputs = observedSimHashInputs.slice(5);
  const observedCandidates = [...new Set(candidateScoringInputs.filter(label => graphLabels.has(label)))];

  return {
    bestMatchConcept: result.bestMatchConcept,
    exactMatch: result.bestMatchConcept === expected,
    similarity: result.similarity,
    engineLatencyMs: result.latencyMs,
    wallTimeMs: Number(wallTimeMs.toFixed(3)),
    candidateCount: observedCandidates.length,
    expectedCandidatePresent: observedCandidates.includes(EXPECTED),
  };
}

function summarizeRepeated(fixture, run) {
  const samples = [];
  for (let index = 0; index < BENCHMARK_SAMPLES; index += 1) {
    samples.push(run());
  }
  const latencies = samples.map(sample => sample.engineLatencyMs).sort((a, b) => a - b);
  const wallTimes = samples.map(sample => sample.wallTimeMs).sort((a, b) => a - b);
  const last = samples[samples.length - 1];
  return {
    targetRank: fixture.targetRank,
    targetRankIsOneBased: fixture.targetRank + 1,
    candidateCount: last.candidateCount,
    expectedCandidatePresent: last.expectedCandidatePresent,
    bestMatchConcept: last.bestMatchConcept,
    exactMatch: last.exactMatch,
    similarity: last.similarity,
    medianEngineLatencyMs: Number(latencies[Math.floor(latencies.length / 2)].toFixed(3)),
    medianWallTimeMs: Number(wallTimes[Math.floor(wallTimes.length / 2)].toFixed(3)),
    samples: samples.length,
  };
}

function benchmarkFixture(fixture) {
  const allValidLabels = fixture.entries
    .map(([, node]) => node.lbl)
    .filter(isProductionEligibleLabel);
  const strategies = {
    productionPrefix65: () => summarizeRepeated(
      fixture,
      () => runProductionQuery(fixture, { useFullGraph: true }),
    ),
    stratified65: () => summarizeRepeated(
      fixture,
      () => runProductionQuery(fixture, {
        candidatePool: evenlySpacedLabels(fixture.entries, DEFAULT_CANDIDATE_LIMIT),
      }),
    ),
    subjectRelationIndex: () => summarizeRepeated(
      fixture,
      () => runProductionQuery(fixture, {
        candidatePool: subjectRelationLabels(fixture, "measures"),
      }),
    ),
    relationSupplementedPrefix65: () => summarizeRepeated(
      fixture,
      () => runProductionQuery(fixture, {
        useFullGraph: true,
        candidatePool: subjectRelationLabels(fixture, "measures"),
      }),
    ),
    fullCandidatePool: () => summarizeRepeated(
      fixture,
      () => runProductionQuery(fixture, { candidatePool: allValidLabels }),
    ),
  };

  return Object.fromEntries(
    Object.entries(strategies).map(([name, execute]) => [name, execute()]),
  );
}

test("production QA candidate scan has a 65-label insertion-order boundary", () => {
  const beforeBoundary = makeFixture(64);
  const afterBoundary = makeFixture(65);
  const included = runProductionQuery(beforeBoundary, { useFullGraph: true });
  const excluded = runProductionQuery(afterBoundary, { useFullGraph: true });

  assert.equal(included.candidateCount, DEFAULT_CANDIDATE_LIMIT);
  assert.equal(included.expectedCandidatePresent, true);
  assert.equal(excluded.candidateCount, DEFAULT_CANDIDATE_LIMIT);
  assert.equal(excluded.expectedCandidatePresent, false);
  assert.notEqual(excluded.bestMatchConcept, EXPECTED);
});

test("subject-relation candidate lookup recovers a concept beyond the prefix cap", () => {
  const fixture = makeFixture(150);
  const indexedLabels = subjectRelationLabels(fixture, "measures");
  const indexed = runProductionQuery(fixture, { candidatePool: indexedLabels });

  assert.deepEqual(indexedLabels, [EXPECTED]);
  assert.equal(indexed.expectedCandidatePresent, true);
  assert.equal(indexed.bestMatchConcept, EXPECTED);
  assert.equal(indexed.exactMatch, true);
});

test("relation-index supplementation recovers late neighbors while preserving prefix fallback", () => {
  const lateNeighbor = makeFixture(150);
  const indexed = runProductionQuery(lateNeighbor, {
    useFullGraph: true,
    candidatePool: subjectRelationLabels(lateNeighbor, "measures"),
  });

  assert.equal(indexed.expectedCandidatePresent, true);
  assert.equal(indexed.bestMatchConcept, EXPECTED);
  assert.equal(indexed.exactMatch, true);
  assert.equal(indexed.candidateCount, DEFAULT_CANDIDATE_LIMIT + 1);

  const noRelation = makeRelationCollisionFixture(150, { missingMeasure: true });
  noRelation.subjectNode.oIds.push("missing-node");
  noRelation.subjectNode.oNames.push(EXPECTED);
  noRelation.subjectNode.oRels.push("measures");
  const fallback = runProductionQuery(noRelation, {
    useFullGraph: true,
    candidatePool: subjectRelationLabels(noRelation, "measures"),
  });

  assert.equal(fallback.expectedCandidatePresent, false);
  assert.notEqual(fallback.bestMatchConcept, EXPECTED);
  assert.equal(fallback.candidateCount, DEFAULT_CANDIDATE_LIMIT);
});

test("subject-relation candidates are filtered by the requested predicate", () => {
  const fixture = makeRelationCollisionFixture(150);
  const measureCandidates = subjectRelationLabels(fixture, "measures");
  const recordCandidates = subjectRelationLabels(fixture, "records");

  assert.deepEqual(measureCandidates, [EXPECTED]);
  assert.deepEqual(recordCandidates, ["temperature"]);

  const measure = runProductionQuery(fixture, {
    candidatePool: measureCandidates,
    question: "What does zephyrite gauge measure?",
    fact: "The zephyrite gauge measures pressure.",
    expected: "pressure",
  });
  const record = runProductionQuery(fixture, {
    candidatePool: recordCandidates,
    question: "What does zephyrite gauge record?",
    fact: "The zephyrite gauge records temperature.",
    expected: "temperature",
  });

  assert.equal(measure.bestMatchConcept, "pressure");
  assert.equal(measure.exactMatch, true);
  assert.equal(record.bestMatchConcept, "temperature");
  assert.equal(record.exactMatch, true);
});

test("relation indexing preserves same-predicate ambiguity rather than inventing a unique edge", () => {
  const fixture = makeRelationCollisionFixture(150, { duplicateMeasure: true });
  const candidates = subjectRelationLabels(fixture, "measures");

  assert.deepEqual(candidates, ["temperature", EXPECTED]);
  const result = runProductionQuery(fixture, {
    candidatePool: candidates,
    question: "What does zephyrite gauge measure?",
    fact: "The zephyrite gauge measures pressure.",
    expected: EXPECTED,
  });
  assert.equal(result.expectedCandidatePresent, true);
  assert.equal(result.bestMatchConcept, EXPECTED);
  assert.equal(result.exactMatch, true);
});

test("missing or dangling subject relations do not manufacture the expected answer", () => {
  const fixture = makeRelationCollisionFixture(150, { missingMeasure: true });
  fixture.subjectNode.oIds.push("missing-node");
  fixture.subjectNode.oNames.push("pressure");
  fixture.subjectNode.oRels.push("measures");
  const candidates = subjectRelationLabels(fixture, "measures");

  assert.deepEqual(candidates, []);
  const result = runProductionQuery(fixture, {
    candidatePool: candidates,
    question: "What does zephyrite gauge measure?",
    fact: "The zephyrite gauge measures pressure.",
    expected: EXPECTED,
  });
  assert.equal(result.expectedCandidatePresent, false);
  assert.notEqual(result.bestMatchConcept, EXPECTED);
  assert.equal(result.exactMatch, false);
});

test("benchmark compares coverage, exact reconstruction and latency across bounded strategies", () => {
  const positions = [10, 64, 65, 80, 120, 150, 199];
  const report = {
    design: "Synthetic controlled candidate-order experiment using the production CompositionalQAEngine.answerQuestion() and real SDR tensor encoding/unbinding. The expected answer is only present in the synthetic graph; it is never injected into the engine candidate pool. The subject-relation alternative obtains its candidate from an explicit outgoing graph edge.",
    candidateLimit: DEFAULT_CANDIDATE_LIMIT,
    graphNodeCount: 200,
    repeatedSamples: BENCHMARK_SAMPLES,
    cases: positions.map(position => {
      const fixture = makeFixture(position);
      return {
        targetRank: position,
        strategies: benchmarkFixture(fixture),
      };
    }),
  };
  console.log("[qa-candidate-coverage] " + JSON.stringify(report));
  assert.equal(report.cases.length, positions.length);
  assert.ok(report.cases.every(item =>
    item.strategies.productionPrefix65.candidateCount === DEFAULT_CANDIDATE_LIMIT
  ));
});
