/**
 * Experimental read-only reverse index for KnowledgeManager SUBJECT queries.
 *
 * This module does not mutate graph nodes or replace the production query path.
 * It builds a snapshot of typed outgoing relations, then uses the snapshot only
 * to scope a call to the existing full-scan implementation. That preserves the
 * production result formatter and all existing polarity/locator semantics.
 *
 * Freshness is intentionally conservative for GraphManager-managed mutations:
 * its graph version and node count must match the captured snapshot. Direct
 * writes to node.oRels that bypass GraphManager are not observable in O(1);
 * callers must rebuild after such writes. See the accompanying experiment
 * notes and regression tests before considering production integration.
 */

const NEGATIVE_STYLES = ["do", "never", "copula", "modal", "modal_copula"];

export function normalizeReverseIndexLabel(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:the|a|an)\s+/i, "")
    .trim();
}

function mapGetOrCreate(map, key, create) {
  let value = map.get(key);
  if (!value) {
    value = create();
    map.set(key, value);
  }
  return value;
}

function readSubjectQuery(knowledge, question) {
  const qa = knowledge?.agent?.qaEngine;
  if (!question || typeof qa?.decomposeQuestion !== "function") return null;

  const query = qa.decomposeQuestion(question);
  if (!query || query.targetRole !== "SUBJECT") return null;

  const rawVerb = normalizeReverseIndexLabel(query.anchors?.verb);
  const rawObject = normalizeReverseIndexLabel(query.anchors?.object);
  if (!rawVerb || !rawObject) return null;

  const candidateVerbs = Array.from(new Set([
    rawVerb,
    knowledge._inflectThirdPerson(rawVerb)
  ].filter(Boolean)));

  let targetObject = rawObject;
  let targetLocator = "";
  const locSplit = rawObject.match(/^(.+?)\s+(?:in|within|at|on)\s+(.+)$/i);
  if (locSplit && locSplit[1] && locSplit[2]) {
    targetObject = normalizeReverseIndexLabel(locSplit[1]);
    targetLocator = normalizeReverseIndexLabel(locSplit[2]);
  }

  const objectCandidates = new Set([rawObject, targetObject]);
  if (candidateVerbs.includes("is")) {
    const helperStripped = normalizeReverseIndexLabel(
      rawObject.replace(/\b(?:to|the|a|an)\b/g, " ")
    );
    if (helperStripped) objectCandidates.add(helperStripped);
  }

  return { candidateVerbs, objectCandidates, targetLocator, query };
}

function proxyMapWithValues(sourceMap, orderedIds, onVisit) {
  return new Proxy(sourceMap, {
    get(target, property) {
      if (property === "values") {
        return function* values() {
          for (const id of orderedIds) {
            const node = target.get(id);
            if (!node) continue;
            onVisit();
            yield node;
          }
        };
      }
      if (property === "entries" || property === Symbol.iterator) {
        return function* entries() {
          for (const id of orderedIds) {
            const node = target.get(id);
            if (node) yield [id, node];
          }
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

/**
 * Snapshot index:
 *   relation -> normalized target label -> ordered Set(subject node IDs)
 *
 * Node order is retained explicitly because the production full scan returns
 * multi-match/conflict candidates in graph Map insertion order.
 */
export class ReadOnlyReverseSubjectIndex {
  constructor(graph) {
    if (!graph?.nodes || typeof graph.nodes.values !== "function") {
      throw new TypeError("A GraphManager-compatible graph is required.");
    }
    this.graph = graph;
    this.byRelationTarget = new Map();
    this.nodeOrder = new Map();
    this.snapshotVersion = null;
    this.snapshotNodeCount = 0;
    this.builtEdgeCount = 0;
    this.builtAtMs = 0;
    this.rebuild();
  }

  rebuild() {
    const graph = this.graph;
    const nodes = graph.nodes;
    const started = performance.now();
    const byRelationTarget = new Map();
    const nodeOrder = new Map();
    let order = 0;
    let edgeCount = 0;

    for (const [nodeId, node] of nodes.entries()) {
      nodeOrder.set(nodeId, order++);
      if (!node || !Array.isArray(node.oIds) || !Array.isArray(node.oRels)) continue;

      for (let edgeIndex = 0; edgeIndex < node.oIds.length; edgeIndex++) {
        const relation = normalizeReverseIndexLabel(node.oRels[edgeIndex]);
        if (!relation) continue;

        const targetId = node.oIds[edgeIndex];
        const target = targetId !== undefined && targetId !== null
          ? nodes.get(targetId)
          : null;
        const fallbackName = node.oNames?.[edgeIndex];
        const targetLabel = normalizeReverseIndexLabel(target?.lbl || fallbackName);
        if (!targetLabel) continue;

        const relationMap = mapGetOrCreate(
          byRelationTarget,
          relation,
          () => new Map()
        );
        const subjects = mapGetOrCreate(
          relationMap,
          targetLabel,
          () => new Set()
        );
        subjects.add(nodeId);
        edgeCount++;
      }
    }

    this.byRelationTarget = byRelationTarget;
    this.nodeOrder = nodeOrder;
    this.snapshotVersion = Number.isFinite(graph.version) ? graph.version : null;
    this.snapshotNodeCount = nodes.size;
    this.builtEdgeCount = edgeCount;
    this.builtAtMs = performance.now() - started;
    return {
      nodeCount: this.snapshotNodeCount,
      indexedEdges: edgeCount,
      buildMs: this.builtAtMs
    };
  }

  freshness() {
    const currentVersion = Number.isFinite(this.graph.version)
      ? this.graph.version
      : null;
    if (currentVersion !== this.snapshotVersion) {
      return { fresh: false, reason: "GRAPH_VERSION_CHANGED" };
    }
    if (!this.graph.nodes || this.graph.nodes.size !== this.snapshotNodeCount) {
      return { fresh: false, reason: "NODE_COUNT_CHANGED" };
    }
    return { fresh: true, reason: "SNAPSHOT_VERSION_MATCH" };
  }

  candidateIdsFor(knowledge, question) {
    const freshness = this.freshness();
    if (!freshness.fresh) {
      return {
        supported: false,
        reason: freshness.reason,
        ids: [],
        candidateCount: 0
      };
    }

    const parsed = readSubjectQuery(knowledge, question);
    if (!parsed) {
      return {
        supported: false,
        reason: "NOT_A_SUPPORTED_SUBJECT_QUERY",
        ids: [],
        candidateCount: 0
      };
    }

    const candidates = new Set();
    const addPosting = (relation, targetLabel) => {
      const byTarget = this.byRelationTarget.get(relation);
      const posting = byTarget?.get(targetLabel);
      if (!posting) return;
      for (const subjectId of posting) candidates.add(subjectId);
    };

    for (const verb of parsed.candidateVerbs) {
      for (const object of parsed.objectCandidates) {
        addPosting(verb, object);
      }

      // Negative fact bundles are indexed by their explicit relation and a
      // target label of fact_negation:<style>:<verb>:<object>|<locator>.
      for (const style of NEGATIVE_STYLES) {
        const relation = `not_${style}_${verb}`;
        const byTarget = this.byRelationTarget.get(relation);
        if (!byTarget) continue;
        const prefix = `fact_negation:${style}:${verb}:`;
        for (const [targetLabel, subjectIds] of byTarget) {
          if (!targetLabel.startsWith(prefix)) continue;
          const scope = targetLabel.slice(prefix.length);
          const separator = scope.indexOf("|");
          const object = separator >= 0 ? scope.slice(0, separator) : scope;
          if (!parsed.objectCandidates.has(object)) continue;
          if (parsed.targetLocator && separator >= 0) {
            const locator = scope.slice(separator + 1);
            if (locator && locator !== parsed.targetLocator) continue;
          }
          for (const subjectId of subjectIds) candidates.add(subjectId);
        }
      }
    }

    const ids = Array.from(candidates);
    ids.sort((a, b) =>
      (this.nodeOrder.get(a) ?? Number.MAX_SAFE_INTEGER) -
      (this.nodeOrder.get(b) ?? Number.MAX_SAFE_INTEGER)
    );
    return {
      supported: true,
      reason: "INDEX_SNAPSHOT",
      ids,
      candidateCount: ids.length,
      query: parsed.query
    };
  }

  /**
   * Run the unchanged production formatter over an indexed candidate scope.
   * If the snapshot is stale or the query is not a SUBJECT query, it safely
   * falls back to the original full graph scan.
   */
  answerQuestion(knowledge, question) {
    if (!knowledge?.agent?.graph ||
        knowledge.agent.graph !== this.graph ||
        typeof knowledge.answerQuestionFromMemory !== "function") {
      throw new TypeError("KnowledgeManager must own the indexed graph.");
    }

    const scope = this.candidateIdsFor(knowledge, question);
    const graph = this.graph;
    const originalNodes = graph.nodes;

    if (!scope.supported) {
      const result = knowledge.answerQuestionFromMemory(question);
      return {
        result,
        strategy: "FULL_SCAN_FALLBACK",
        reason: scope.reason,
        candidateCount: 0,
        visitedNodes: graph.nodes.size
      };
    }

    let visitedNodes = 0;
    try {
      graph.nodes = proxyMapWithValues(originalNodes, scope.ids, () => {
        visitedNodes++;
      });
      const result = knowledge.answerQuestionFromMemory(question);
      return {
        result,
        strategy: "INDEXED_CANDIDATES",
        reason: scope.reason,
        candidateCount: scope.candidateCount,
        visitedNodes
      };
    } finally {
      graph.nodes = originalNodes;
    }
  }

  stats() {
    return {
      nodeCount: this.snapshotNodeCount,
      indexedEdges: this.builtEdgeCount,
      relationCount: this.byRelationTarget.size,
      buildMs: this.builtAtMs,
      freshness: this.freshness()
    };
  }
}

/**
 * Full-scan oracle helper for A/B tests. It deliberately delegates to the
 * existing production implementation without changing any graph state.
 */
export function answerWithFullScan(knowledge, question) {
  return knowledge.answerQuestionFromMemory(question);
}
