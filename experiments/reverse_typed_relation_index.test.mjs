import assert from "node:assert/strict";
import test from "node:test";
import { GraphManager } from "../src/memory/GraphManager.js";
import { KnowledgeManager } from "../src/agent/KnowledgeManager.js";
import {
  buildReverseTypedRelationIndex,
  getReverseSubjectCandidateIds,
  isReverseTypedRelationIndexCurrent,
  normalizeReverseIndexLabel,
  REVERSE_INDEX_NEGATIVE_STYLES,
} from "./reverse_typed_relation_index.mjs";

// Keep KnowledgeManager's original first-match denial order for the oracle.
const NEGATIVE_STYLES = ["do", "never", "copula", "modal", "modal_copula"];
const normalize = normalizeReverseIndexLabel;
const GENERIC_LABELS = new Set([
  "entity", "context", "it", "its", "they", "them", "their",
  "this", "that", "these", "those", "he", "she", "i", "we", "you",
]);

function makeNode(id, lbl) {
  return { id, lbl, oIds: [], oNames: [], oRels: [] };
}

function addNode(graph, id, lbl) {
  const node = makeNode(id, lbl);
  graph.nodes.set(id, node);
  return node;
}

function addEdge(graph, sourceId, targetId, targetLabel, relation) {
  let target = graph.nodes.get(targetId);
  if (!target) target = addNode(graph, targetId, targetLabel);
  const source = graph.nodes.get(sourceId);
  assert.ok(source, `missing source ${sourceId}`);
  source.oIds.push(targetId);
  source.oNames.push(targetLabel);
  source.oRels.push(relation);
  graph.version++;
}

function findNodeRelations(graph, node, relation) {
  const matches = [];
  if (!node) return matches;
  const ids = node.oIds || [];
  const names = node.oNames || [];
  const relations = node.oRels || [];
  for (let index = 0; index < ids.length; index++) {
    if (normalize(relations[index]) !== relation) continue;
    const target = graph.nodes.get(ids[index]);
    const label = normalize(target?.lbl || names[index]);
    if (label && !matches.some(match => match.label === label)) {
      matches.push({ label, node: target || null });
    }
  }
  return matches;
}

function findQualifierMatches(graph, node, verb, object, allowLegacyGeneric = false) {
  const prefix = `fact_locator:${object}|`;
  const definitions = [
    { relation: `${verb}_unit:${object}`, type: "MEASUREMENT_UNIT" },
    { relation: `${verb}_location:${object}`, type: "PHYSICAL_LOCATION" },
    { relation: `${verb}_in:${object}`, type: null },
  ];
  const matches = [];
  const seen = new Set();
  for (const definition of definitions) {
    for (const match of findNodeRelations(graph, node, definition.relation)) {
      const value = match.label.startsWith(prefix)
        ? match.label.slice(prefix.length)
        : match.label;
      const type = definition.type || "UNKNOWN";
      const key = `${type}\\u001f${value}`;
      if (!value || seen.has(key)) continue;
      seen.add(key);
      matches.push({ label: value, type });
    }
  }
  if (matches.length === 0 && allowLegacyGeneric) {
    for (const match of findNodeRelations(graph, node, `${verb}_in`)) {
      const value = match.label.startsWith(prefix)
        ? match.label.slice(prefix.length)
        : match.label;
      const key = `UNKNOWN\\u001f${value}`;
      if (!value || seen.has(key)) continue;
      seen.add(key);
      matches.push({ label: value, type: "UNKNOWN" });
    }
  }
  return matches;
}

function parseNegativeMatches(graph, node, verb) {
  return NEGATIVE_STYLES.flatMap(style => {
    const prefix = `fact_negation:${style}:${verb}:`;
    return findNodeRelations(graph, node, `not_${style}_${verb}`).map(match => {
      const scope = match.label.startsWith(prefix) ? match.label.slice(prefix.length) : "";
      const separator = scope.indexOf("|");
      return {
        label: match.label,
        style,
        object: separator >= 0 ? scope.slice(0, separator) : scope,
        locator: separator >= 0 ? scope.slice(separator + 1) : "",
      };
    });
  }).filter(match => match.object);
}

/**
 * Test-only reproduction of the existing KnowledgeManager full graph scan.
 * Both full and indexed paths run this same exact subject/edge match routine.
 */
function collectSubjectMatches(graph, sourceIds, candidateVerbs, objectCandidates) {
  const positiveMatches = [];
  const negativeMatches = [];

  for (const sourceId of sourceIds) {
    const node = graph.nodes.get(sourceId);
    if (!node || !node.lbl) continue;
    const subject = normalize(node.lbl);
    if (
      !subject ||
      subject.startsWith("fact_locator:") ||
      subject.startsWith("fact_negation:") ||
      subject.startsWith("sentence:") ||
      GENERIC_LABELS.has(subject)
    ) continue;

    for (const verb of candidateVerbs) {
      const positiveEdges = findNodeRelations(graph, node, verb);
      for (const edge of positiveEdges) {
        if (!objectCandidates.has(edge.label)) continue;
        const qualifiers = findQualifierMatches(
          graph,
          node,
          verb,
          edge.label,
          positiveEdges.length === 1,
        );
        if (!positiveMatches.some(match =>
          match.subject === subject && match.verb === verb && match.object === edge.label
        )) {
          positiveMatches.push({
            sourceId,
            subject,
            verb,
            object: edge.label,
            qualifiers,
          });
        }
      }

      for (const negative of parseNegativeMatches(graph, node, verb)) {
        if (!objectCandidates.has(negative.object)) continue;
        if (!negativeMatches.some(match =>
          match.subject === subject && match.verb === verb && match.object === negative.object
        )) {
          negativeMatches.push({
            sourceId,
            subject,
            verb,
            object: negative.object,
            locator: negative.locator,
            style: negative.style,
          });
        }
      }
    }
  }

  const sortMatches = (a, b) =>
    a.sourceId.localeCompare(b.sourceId) ||
    a.verb.localeCompare(b.verb) ||
    a.object.localeCompare(b.object);

  positiveMatches.sort(sortMatches);
  negativeMatches.sort(sortMatches);
  return { positiveMatches, negativeMatches };
}

function fullScan(graph, verbs, objects) {
  return collectSubjectMatches(graph, graph.nodes.keys(), verbs, objects);
}

function indexedScan(graph, index, verbs, objects) {
  const candidates = getReverseSubjectCandidateIds(index, verbs, objects);
  return collectSubjectMatches(graph, candidates, verbs, objects);
}

function createStructuredGraph() {
  const graph = { nodes: new Map(), version: 1 };

  addNode(graph, "subj-gauge", "Zephyrite Gauge");
  addNode(graph, "subj-sensor", "Zephyrite Sensor");
  addNode(graph, "subj-valve", "Zephyrite Valve");
  addNode(graph, "subj-pump", "Hydraulic Pump");
  addNode(graph, "generic-it", "it");
  addNode(graph, "sentence-node", "sentence:the gauge measures airflow");
  addNode(graph, "locator-node", "fact_locator:airflow|knots");
  addNode(graph, "negation-node", "fact_negation:do:measures:humidity|knots");

  addEdge(graph, "subj-gauge", "object-airflow", "airflow", "measures");
  addEdge(graph, "subj-gauge", "unit-knots", "fact_locator:airflow|knots", "measures_unit:airflow");
  addEdge(graph, "subj-gauge", "place-engine", "fact_locator:airflow|engine room", "measures_location:airflow");
  addEdge(graph, "subj-gauge", "object-airflow-alias", "The Airflow", "measures");

  addEdge(graph, "subj-sensor", "object-pressure", "pressure", "measures");
  addEdge(graph, "subj-sensor", "unit-kpa", "fact_locator:pressure|kilopascals", "measures_unit:pressure");
  addEdge(graph, "subj-sensor", "negative-humidity", "fact_negation:do:measures:humidity|knots", "not_do_measures");

  addEdge(graph, "subj-valve", "object-pump", "pump", "connected_to");
  addEdge(graph, "subj-valve", "negative-pump", "fact_negation:never:connected_to:pump|engine room", "not_never_connected_to");

  addEdge(graph, "subj-pump", "object-motor", "motor", "is");
  addEdge(graph, "subj-pump", "negative-motor", "fact_negation:modal:is:motor|", "not_modal_is");
  addEdge(graph, "subj-pump", "negative-operational", "fact_negation:copula:is:operational|", "not_copula_is");
  addEdge(graph, "subj-pump", "negative-configured", "fact_negation:modal_copula:is:configured|", "not_modal_copula_is");

  // A legacy edge with its display name stored in oNames but no target Map entry.
  const legacy = graph.nodes.get("subj-valve");
  legacy.oIds.push("missing-target");
  legacy.oNames.push("pump");
  legacy.oRels.push("connected_to");

  // Generic/sentence/locator nodes carry edges too, but are filtered from subject answers.
  addEdge(graph, "generic-it", "object-airflow-2", "airflow", "measures");
  addEdge(graph, "sentence-node", "object-airflow-3", "airflow", "measures");
  addEdge(graph, "locator-node", "object-airflow-4", "airflow", "measures");
  return graph;
}

test("read-only reverse index exactly matches the current full scan for positive, negative, and qualified claims", () => {
  const graph = createStructuredGraph();
  const verbs = ["measure", "measures", "connected_to", "is"];
  const objects = new Set(["airflow", "pressure", "humidity", "pump", "motor", "operational", "configured"]);
  const index = buildReverseTypedRelationIndex(graph);

  assert.deepEqual(indexedScan(graph, index, verbs, objects), fullScan(graph, verbs, objects));
  assert.ok(indexedScan(graph, index, verbs, objects).positiveMatches.some(match =>
    match.subject === "zephyrite gauge" &&
    match.qualifiers.some(q => q.type === "MEASUREMENT_UNIT" && q.label === "knots") &&
    match.qualifiers.some(q => q.type === "PHYSICAL_LOCATION" && q.label === "engine room")
  ));
  assert.ok(indexedScan(graph, index, verbs, objects).negativeMatches.some(match =>
    match.subject === "zephyrite sensor" &&
    match.object === "humidity" &&
    match.style === "do" &&
    match.locator === "knots"
  ));
  assert.ok(indexedScan(graph, index, verbs, objects).negativeMatches.some(match =>
    match.subject === "zephyrite valve" &&
    match.object === "pump" &&
    match.style === "never"
  ));
  assert.ok(indexedScan(graph, index, verbs, objects).negativeMatches.some(match =>
    match.subject === "hydraulic pump" &&
    match.object === "operational" &&
    match.style === "copula"
  ));
  assert.ok(indexedScan(graph, index, verbs, objects).negativeMatches.some(match =>
    match.subject === "hydraulic pump" &&
    match.object === "configured" &&
    match.style === "modal_copula"
  ));
  assert.equal(isReverseTypedRelationIndexCurrent(index, graph), true);
});

test("indexed candidates preserve actual KnowledgeManager answer output against the full graph", () => {
  const graph = createStructuredGraph();
  const questionSpec = {
    targetRole: "SUBJECT",
    anchors: { verb: "measures", object: "airflow" },
  };

  const answerWithNodesView = candidateIds => {
    const nodes = candidateIds
      ? {
          get: id => graph.nodes.get(id),
          values: () => Array.from(candidateIds, id => graph.nodes.get(id)).filter(Boolean).values(),
        }
      : graph.nodes;
    const manager = Object.create(KnowledgeManager.prototype);
    manager.agent = {
      graph: { nodes },
      qaEngine: { decomposeQuestion: () => questionSpec },
    };
    // This branch is the real KnowledgeManager full-scan oracle, deliberately
    // bypassing the production cache so it cannot compare the index with itself.
    manager._getReverseSubjectCandidateIds = () => null;
    return manager.answerQuestionFromMemory("Who measures airflow?");
  };

  const verbs = ["measures"];
  const objects = new Set(["airflow"]);
  const index = buildReverseTypedRelationIndex(graph);
  const candidates = getReverseSubjectCandidateIds(index, verbs, objects);
  assert.deepEqual(answerWithNodesView(candidates), answerWithNodesView(null));

  const sensor = graph.nodes.get("subj-sensor");
  addEdge(graph, sensor.id, "positive-humidity", "humidity", "measures");
  const conflictSpec = {
    targetRole: "SUBJECT",
    anchors: { verb: "measures", object: "humidity" },
  };
  const fullManager = Object.create(KnowledgeManager.prototype);
  fullManager.agent = {
    graph: { nodes: graph.nodes },
    qaEngine: { decomposeQuestion: () => conflictSpec },
  };
  fullManager._getReverseSubjectCandidateIds = () => null;
  const freshIndex = buildReverseTypedRelationIndex(graph);
  const conflictCandidates = getReverseSubjectCandidateIds(
    freshIndex,
    ["measures"],
    new Set(["humidity"]),
  );
  const indexedManager = Object.create(KnowledgeManager.prototype);
  indexedManager.agent = {
    graph: {
      nodes: {
        get: id => graph.nodes.get(id),
        values: () => Array.from(conflictCandidates, id => graph.nodes.get(id)).filter(Boolean).values(),
      },
    },
    qaEngine: { decomposeQuestion: () => conflictSpec },
  };
  indexedManager._getReverseSubjectCandidateIds = () => null;
  assert.deepEqual(
    indexedManager.answerQuestionFromMemory("Who measures humidity?"),
    fullManager.answerQuestionFromMemory("Who measures humidity?"),
  );
  assert.equal(
    indexedManager.answerQuestionFromMemory("Who measures humidity?")?.conflict,
    true,
    "positive/negative conflict result must survive candidate narrowing",
  );
});

test("insertion-order permutations preserve the same reverse subject match set", () => {
  const baseline = createStructuredGraph();
  const verbs = ["measure", "measures", "connected_to", "is"];
  const objects = new Set(["airflow", "pressure", "humidity", "pump", "motor"]);
  const expected = fullScan(baseline, verbs, objects);

  for (let seed = 1; seed <= 8; seed++) {
    const entries = Array.from(baseline.nodes.entries());
    let state = (seed * 0x9e3779b1) >>> 0;
    for (let index = entries.length - 1; index > 0; index--) {
      state = (1664525 * state + 1013904223) >>> 0;
      const swap = state % (index + 1);
      [entries[index], entries[swap]] = [entries[swap], entries[index]];
    }
    const graph = { nodes: new Map(entries), version: baseline.version };
    const index = buildReverseTypedRelationIndex(graph);
    assert.deepEqual(indexedScan(graph, index, verbs, objects), expected, `seed ${seed}`);
  }
});

test("negative-style first-match precedence remains identical to KnowledgeManager", () => {
  const graph = { nodes: new Map(), version: 1 };
  const subject = addNode(graph, "one-subject", "Zephyrite Sensor");
  addEdge(graph, subject.id, "negative-do", "fact_negation:do:measures:humidity|knots", "not_do_measures");
  addEdge(graph, subject.id, "negative-modal", "fact_negation:modal:measures:humidity|knots", "not_modal_measures");

  const verbs = ["measures"];
  const objects = new Set(["humidity"]);
  const index = buildReverseTypedRelationIndex(graph);
  const expected = fullScan(graph, verbs, objects);
  const actual = indexedScan(graph, index, verbs, objects);

  assert.deepEqual(actual, expected);
  assert.equal(actual.negativeMatches.length, 1);
  assert.equal(actual.negativeMatches[0].style, "do",
    "the original KnowledgeManager NEGATIVE_STYLES order remains authoritative");
});

test("candidate iteration preserves full-scan first-match order for duplicate subject labels", () => {
  const graph = { nodes: new Map(), version: 1 };
  const first = addNode(graph, "duplicate-first", "Zephyrite Sensor");
  const second = addNode(graph, "duplicate-second", "zephyrite sensor");
  addEdge(graph, first.id, "duplicate-pressure-a", "pressure", "measures");
  addEdge(graph, first.id, "duplicate-unit-a", "fact_locator:pressure|kilopascals", "measures_unit:pressure");
  addEdge(graph, second.id, "duplicate-pressure-b", "pressure", "measures");
  addEdge(graph, second.id, "duplicate-unit-b", "fact_locator:pressure|psi", "measures_unit:pressure");

  const objects = new Set(["pressure"]);
  const verbs = ["measures"];
  const index = buildReverseTypedRelationIndex(graph);
  const candidates = Array.from(getReverseSubjectCandidateIds(index, verbs, objects));

  assert.deepEqual(candidates.slice(0, 2), ["duplicate-first", "duplicate-second"]);
  const expected = fullScan(graph, verbs, objects);
  const actual = indexedScan(graph, index, verbs, objects);
  assert.deepEqual(actual, expected);
  assert.equal(actual.positiveMatches.length, 1,
    "the production scan deduplicates by normalized subject label, verb and object");
  assert.equal(actual.positiveMatches[0].sourceId, "duplicate-first");
  assert.deepEqual(actual.positiveMatches[0].qualifiers, [
    { label: "kilopascals", type: "MEASUREMENT_UNIT" },
  ]);
});

test("candidate ordering follows source graph order even when object-candidate order differs", () => {
  const graph = { nodes: new Map(), version: 1 };
  const first = addNode(graph, "first", "First Device");
  const second = addNode(graph, "second", "Second Device");
  addEdge(graph, first.id, "first-airflow", "airflow", "measures");
  addEdge(graph, second.id, "second-pressure", "pressure", "measures");

  const index = buildReverseTypedRelationIndex(graph);
  const candidates = Array.from(getReverseSubjectCandidateIds(
    index,
    ["measures"],
    new Set(["pressure", "airflow"]),
  ));
  assert.deepEqual(candidates, ["first", "second"]);
});

test("GraphManager reverse snapshot freshness follows relationVersion, not scalar graph version", () => {
  const graph = new GraphManager();
  const source = makeNode("source", "Zephyrite Sensor");
  const target = makeNode("target", "airflow");
  graph.nodes.set(source.id, source);
  graph.nodes.set(target.id, target);
  graph.addNeighbor(source, target.id, target.lbl, "measures");

  const snapshot = buildReverseTypedRelationIndex(graph);
  assert.equal(snapshot.generationKind, "relationVersion");
  assert.equal(snapshot.relationVersion, graph.relationVersion);
  assert.equal(snapshot.graphVersion, null);
  assert.equal(isReverseTypedRelationIndexCurrent(snapshot, graph), true);

  const relationGeneration = graph.relationVersion;
  graph.version++;
  assert.equal(graph.relationVersion, relationGeneration);
  assert.equal(isReverseTypedRelationIndexCurrent(snapshot, graph), true,
    "unrelated scalar/general graph version changes must not invalidate relation snapshots");

  graph.relationVersion++;
  assert.equal(isReverseTypedRelationIndexCurrent(snapshot, graph), false,
    "a relation-only mutation must invalidate the reverse snapshot");
});

test("rebuilding after persistence-style hydration restores the same index parity", () => {
  const original = createStructuredGraph();
  const verbs = ["measure", "measures", "connected_to", "is"];
  const objects = new Set(["airflow", "pressure", "humidity", "pump", "motor"]);
  const expected = fullScan(original, verbs, objects);

  const hydratedNodes = new Map(
    Array.from(original.nodes.entries()).map(([id, node]) => [
      id,
      {
        ...node,
        oIds: [...(node.oIds || [])],
        oNames: [...(node.oNames || [])],
        oRels: [...(node.oRels || [])],
      },
    ]),
  );
  const reloaded = { nodes: hydratedNodes, version: 1 };
  const rebuilt = buildReverseTypedRelationIndex(reloaded);
  assert.deepEqual(indexedScan(reloaded, rebuilt, verbs, objects), expected);
  assert.equal(rebuilt.graphVersion, 1);
});

test("snapshot version detects GraphManager-style edge additions and removals", () => {
  const graph = createStructuredGraph();
  const verbs = ["measures"];
  const objects = new Set(["airflow", "temperature"]);
  const before = buildReverseTypedRelationIndex(graph);

  const newSubject = addNode(graph, "new-subject", "New Air Sensor");
  addEdge(graph, newSubject.id, "new-airflow", "airflow", "measures");
  assert.equal(isReverseTypedRelationIndexCurrent(before, graph), false);

  const afterAdd = buildReverseTypedRelationIndex(graph);
  assert.deepEqual(indexedScan(graph, afterAdd, verbs, objects), fullScan(graph, verbs, objects));
  assert.ok(indexedScan(graph, afterAdd, verbs, objects).positiveMatches.some(m => m.subject === "new air sensor"));

  newSubject.oIds.length = 0;
  newSubject.oNames.length = 0;
  newSubject.oRels.length = 0;
  graph.version++;
  assert.equal(isReverseTypedRelationIndexCurrent(afterAdd, graph), false);

  const afterRemove = buildReverseTypedRelationIndex(graph);
  assert.deepEqual(indexedScan(graph, afterRemove, verbs, objects), fullScan(graph, verbs, objects));
  assert.ok(!indexedScan(graph, afterRemove, verbs, objects).positiveMatches.some(m => m.subject === "new air sensor"));
});

test("direct outgoing-array edits can bypass graph-version invalidation", () => {
  const graph = createStructuredGraph();
  const verbs = ["measures"];
  const objects = new Set(["temperature"]);
  const snapshot = buildReverseTypedRelationIndex(graph);

  const subject = graph.nodes.get("subj-valve");
  const target = addNode(graph, "untracked-temperature-target", "temperature");
  subject.oIds.push(target.id);
  subject.oNames.push(target.lbl);
  subject.oRels.push("measures");
  // Deliberately do not increment graph.version: this mimics direct array
  // writes in HierarchicalBinder and MemoryOrchestrator.
  assert.equal(isReverseTypedRelationIndexCurrent(snapshot, graph), true);

  const full = fullScan(graph, verbs, objects);
  const indexed = indexedScan(graph, snapshot, verbs, objects);
  assert.notDeepEqual(indexed, full,
    "version-only invalidation must be considered insufficient for raw edge writers");

  const rebuilt = buildReverseTypedRelationIndex(graph);
  assert.deepEqual(indexedScan(graph, rebuilt, verbs, objects), full);
});

test("large repeated-query experiment matches the oracle while reducing per-query candidates", () => {
  const graph = { nodes: new Map(), version: 1 };
  const sourceCount = 30_000;
  addNode(graph, "target-airflow", "airflow");
  addNode(graph, "target-pressure", "pressure");
  addNode(graph, "target-temperature", "temperature");

  for (let index = 0; index < sourceCount; index++) {
    const id = `subject-${index}`;
    addNode(graph, id, `sensor model ${index}`);
    const node = graph.nodes.get(id);
    if (index % 997 === 0) addEdge(graph, id, "target-pressure", "pressure", "measures");
    else if (index % 251 === 0) addEdge(graph, id, "target-airflow", "airflow", "measures");
    else addEdge(graph, id, "target-temperature", "temperature", "measures");
  }

  const verbs = ["measures"];
  const objects = new Set(["airflow", "pressure"]);
  const buildStarted = performance.now();
  const index = buildReverseTypedRelationIndex(graph);
  const buildMs = performance.now() - buildStarted;

  const queryCount = 80;
  const fullStarted = performance.now();
  let fullResult = null;
  for (let query = 0; query < queryCount; query++) {
    fullResult = fullScan(graph, verbs, objects);
  }
  const fullScanMs = performance.now() - fullStarted;

  const indexedStarted = performance.now();
  let indexedResult = null;
  let candidateCount = 0;
  for (let query = 0; query < queryCount; query++) {
    const candidates = getReverseSubjectCandidateIds(index, verbs, objects);
    candidateCount = candidates.size;
    indexedResult = collectSubjectMatches(graph, candidates, verbs, objects);
  }
  const indexedQueryMs = performance.now() - indexedStarted;

  assert.deepEqual(indexedResult, fullResult);
  assert.ok(candidateCount < graph.nodes.size / 100);
  assert.equal(index.sourceNodeCount, graph.nodes.size);
  assert.equal(index.graphVersion, graph.version);

  console.log(
    `[REVERSE RELATION INDEX] nodes=${graph.nodes.size} edges=${index.edgeCount} ` +
    `candidates=${candidateCount} queries=${queryCount} ` +
    `buildMs=${buildMs.toFixed(2)} fullScanMs=${fullScanMs.toFixed(2)} ` +
    `indexedQueryMs=${indexedQueryMs.toFixed(2)}`
  );
});
