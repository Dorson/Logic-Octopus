export const REVERSE_INDEX_NEGATIVE_STYLES = Object.freeze([
  "modal_copula",
  "copula",
  "never",
  "modal",
  "do",
]);

export const DEFAULT_MAX_REVERSE_INDEX_NODES = 50_000;
export const DEFAULT_MAX_REVERSE_INDEX_SCANNED_EDGES = 250_000;

export function normalizeReverseIndexLabel(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:the|a|an)\s+/i, "")
    .trim();
}

function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function relationGeneration(graph) {
  if (Number.isSafeInteger(graph?.relationVersion)) {
    return {
      generationKind: "relationVersion",
      relationVersion: graph.relationVersion,
      graphVersion: null,
    };
  }
  return {
    generationKind: "graphVersion",
    relationVersion: null,
    graphVersion: Number.isSafeInteger(graph?.version) ? graph.version : null,
  };
}

function emptyIndex(graph, {
  available = false,
  reason = "graph-unavailable",
  sourceNodeCount = 0,
  scannedEdges = 0,
  buildDurationMs = 0,
} = {}) {
  return {
    available,
    reason,
    byRelation: new Map(),
    sourceOrder: new Map(),
    sourceNodeCount,
    scannedEdges,
    indexedEntries: 0,
    buildDurationMs,
    ...relationGeneration(graph),
  };
}

function mapSet(map, key) {
  let value = map.get(key);
  if (!value) {
    value = new Set();
    map.set(key, value);
  }
  return value;
}

function relationBucket(index, relation) {
  let bucket = index.get(relation);
  if (!bucket) {
    bucket = new Map();
    index.set(relation, bucket);
  }
  return bucket;
}

function resolveNegativeObject(relation, targetLabel, normalize, negativeStyles) {
  for (const style of negativeStyles) {
    const relationPrefix = `not_${style}_`;
    if (!relation.startsWith(relationPrefix)) continue;

    const verb = relation.slice(relationPrefix.length);
    if (!verb) return null;

    const payloadPrefix = `fact_negation:${style}:${verb}:`;
    if (!targetLabel.startsWith(payloadPrefix)) return null;

    const scope = targetLabel.slice(payloadPrefix.length);
    const separator = scope.indexOf("|");
    const object = separator >= 0 ? scope.slice(0, separator) : scope;

    // KnowledgeManager parses this scope substring verbatim after normalizing
    // the complete target label. Do not article-strip the object a second time.
    return object || null;
  }
  return null;
}

/**
 * Builds a bounded read-only reverse index for structured-memory SUBJECT
 * queries: (relation, normalized object label) -> source node IDs.
 *
 * The snapshot is valid only for the GraphManager relationVersion (or the
 * graph.version fallback used by plain test fixtures). If the graph exceeds
 * the configured node/edge budget, the caller must keep using its full scan.
 */
export function buildReverseTypedRelationIndex(graph, {
  normalize = normalizeReverseIndexLabel,
  negativeStyles = REVERSE_INDEX_NEGATIVE_STYLES,
  maxSourceNodes = DEFAULT_MAX_REVERSE_INDEX_NODES,
  maxScannedEdges = DEFAULT_MAX_REVERSE_INDEX_SCANNED_EDGES,
} = {}) {
  const startedAt = nowMs();
  const nodes = graph?.nodes;
  if (!(nodes instanceof Map)) {
    return emptyIndex(graph, {
      reason: "graph-unavailable",
      buildDurationMs: Math.max(0, nowMs() - startedAt),
    });
  }

  const sourceNodeCount = nodes.size;
  if (!Number.isSafeInteger(maxSourceNodes) || maxSourceNodes < 0 ||
      sourceNodeCount > maxSourceNodes) {
    return emptyIndex(graph, {
      reason: "source-node-budget-exceeded",
      sourceNodeCount,
      buildDurationMs: Math.max(0, nowMs() - startedAt),
    });
  }

  const allowedStyles = Array.isArray(negativeStyles)
    ? negativeStyles.slice()
    : REVERSE_INDEX_NEGATIVE_STYLES.slice();
  const byRelation = new Map();
  const sourceOrder = new Map();
  let scannedEdges = 0;
  let indexedEntries = 0;
  let order = 0;

  for (const [sourceId, node] of nodes.entries()) {
    const sourceOrderIndex = order++;
    if (!node || !node.lbl) continue;

    const ids = node.oIds || [];
    const names = node.oNames || [];
    const relations = node.oRels || [];

    for (let index = 0; index < ids.length; index++) {
      scannedEdges++;
      if (scannedEdges > maxScannedEdges) {
        return emptyIndex(graph, {
          reason: "scanned-edge-budget-exceeded",
          sourceNodeCount,
          scannedEdges,
          buildDurationMs: Math.max(0, nowMs() - startedAt),
        });
      }

      const relation = normalize(relations[index]);
      if (!relation) continue;

      const target = nodes.get(ids[index]);
      const targetLabel = normalize(target?.lbl || names[index]);
      if (!targetLabel) continue;

      let lookupLabel = targetLabel;
      if (relation.startsWith("not_")) {
        lookupLabel = resolveNegativeObject(
          relation,
          targetLabel,
          normalize,
          allowedStyles,
        );
        if (!lookupLabel) continue;
        if (!allowedStyles.some(style => relation.startsWith(`not_${style}_`))) continue;
      }

      mapSet(relationBucket(byRelation, relation), lookupLabel).add(sourceId);
      if (!sourceOrder.has(sourceId)) sourceOrder.set(sourceId, sourceOrderIndex);
      indexedEntries++;
    }
  }

  return {
    available: true,
    reason: null,
    byRelation,
    sourceOrder,
    sourceNodeCount,
    scannedEdges,
    indexedEntries,
    buildDurationMs: Math.max(0, nowMs() - startedAt),
    normalize,
    negativeStyles: allowedStyles,
    ...relationGeneration(graph),
  };
}

export function isReverseTypedRelationIndexCurrent(index, graph) {
  if (!index) return false;
  if (index.generationKind === "relationVersion") {
    return Number.isSafeInteger(index.relationVersion) &&
      Number.isSafeInteger(graph?.relationVersion) &&
      index.relationVersion === graph.relationVersion;
  }
  return Number.isSafeInteger(index.graphVersion) &&
    Number.isSafeInteger(graph?.version) &&
    index.graphVersion === graph.version;
}

/**
 * Returns null when the snapshot is unavailable or invalid; an empty Set is a
 * valid result meaning no source nodes match the requested relation/object.
 */
export function getReverseSubjectCandidateIds(index, verbs, objectCandidates) {
  if (!index?.available || !index?.byRelation ||
      !Array.isArray(verbs) || !objectCandidates) return null;

  const normalize = index.normalize || normalizeReverseIndexLabel;
  const objects = objectCandidates instanceof Set
    ? objectCandidates
    : new Set(objectCandidates);
  const result = new Set();

  for (const verb of verbs) {
    const relation = normalize(verb);
    if (!relation) continue;

    const positiveBuckets = index.byRelation.get(relation);
    for (const object of objects) {
      const normalizedObject = normalize(object);
      for (const id of positiveBuckets?.get(normalizedObject) || []) {
        result.add(id);
      }

      for (const style of index.negativeStyles || REVERSE_INDEX_NEGATIVE_STYLES) {
        const negativeBuckets = index.byRelation.get(`not_${style}_${relation}`);
        for (const id of negativeBuckets?.get(normalizedObject) || []) {
          result.add(id);
        }
      }
    }
  }

  const sourceOrder = index.sourceOrder;
  if (sourceOrder instanceof Map && result.size > 1) {
    const orderedIds = Array.from(result);
    orderedIds.sort((left, right) =>
      (sourceOrder.get(left) ?? Number.MAX_SAFE_INTEGER) -
      (sourceOrder.get(right) ?? Number.MAX_SAFE_INTEGER)
    );
    return new Set(orderedIds);
  }
  return result;
}
