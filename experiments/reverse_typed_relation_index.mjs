export const REVERSE_INDEX_NEGATIVE_STYLES = Object.freeze([
  "modal_copula",
  "copula",
  "never",
  "modal",
  "do",
]);

/**
 * Same label normalization used by KnowledgeManager.answerQuestionFromMemory.
 * Kept local to the experiment so production code remains untouched.
 */
export function normalizeReverseIndexLabel(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:the|a|an)\s+/i, "")
    .trim();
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

function resolveNegativeObject(relation, targetLabel, normalize) {
  for (const style of REVERSE_INDEX_NEGATIVE_STYLES) {
    const relationPrefix = `not_${style}_`;
    if (!relation.startsWith(relationPrefix)) continue;

    const verb = relation.slice(relationPrefix.length);
    if (!verb) return null;

    const payloadPrefix = `fact_negation:${style}:${verb}:`;
    if (!targetLabel.startsWith(payloadPrefix)) return null;

    const scope = targetLabel.slice(payloadPrefix.length);
    const separator = scope.indexOf("|");
    const object = separator >= 0 ? scope.slice(0, separator) : scope;
    // parseNodeNegativeRelations returns this scope substring verbatim after
    // normalizing the complete target label; do not strip articles a second time.
    return object || null;
  }
  return null;
}

/**
 * Read-only derived index for the reverse SUBJECT scan in
 * KnowledgeManager.answerQuestionFromMemory().
 *
 * The index maps (relation, normalized object-label) -> source node IDs.
 * Positive assertions use their target-node label. Negative assertions use
 * the object parsed from the fact_negation:<style>:<verb>:<object>|... bundle.
 *
 * It is a snapshot: callers must rebuild after graph mutations. This explicit
 * limitation is deliberate for the parity experiment; no production mutation
 * hooks or persisted state are introduced here.
 */
export function buildReverseTypedRelationIndex(graph, {
  normalize = normalizeReverseIndexLabel,
  negativeStyles = REVERSE_INDEX_NEGATIVE_STYLES,
} = {}) {
  const nodes = graph?.nodes;
  if (!(nodes instanceof Map)) {
    const usesRelationVersion = Number.isSafeInteger(graph?.relationVersion);
    return {
      byRelation: new Map(),
      sourceNodeCount: 0,
      edgeCount: 0,
      indexedEntries: 0,
      generationKind: usesRelationVersion ? "relationVersion" : "graphVersion",
      relationVersion: usesRelationVersion ? graph.relationVersion : null,
      graphVersion: usesRelationVersion ? null : (Number.isSafeInteger(graph?.version) ? graph.version : null),
      negativeStyles: REVERSE_INDEX_NEGATIVE_STYLES.slice(),
      normalize,
      sourceOrder: new Map(),
    };
  }

  const allowedStyles = Array.isArray(negativeStyles)
    ? negativeStyles.slice()
    : REVERSE_INDEX_NEGATIVE_STYLES.slice();
  const byRelation = new Map();
  const sourceOrder = new Map();
  let sourceOrderCounter = 0;
  let sourceNodeCount = 0;
  let edgeCount = 0;
  let indexedEntries = 0;

  for (const [sourceId, node] of nodes.entries()) {
    sourceOrder.set(sourceId, sourceOrderCounter++);
    if (!node || !node.lbl) continue;
    sourceNodeCount++;

    const ids = node.oIds || [];
    const names = node.oNames || [];
    const relations = node.oRels || [];
    for (let index = 0; index < ids.length; index++) {
      const relation = normalize(relations[index]);
      if (!relation) continue;

      const target = nodes.get(ids[index]);
      const targetLabel = normalize(target?.lbl || names[index]);
      if (!targetLabel) continue;
      edgeCount++;

      let lookupLabel = targetLabel;
      if (relation.startsWith("not_")) {
        lookupLabel = resolveNegativeObject(relation, targetLabel, normalize);
        if (!lookupLabel) continue;

        // Only the explicit negative style grammar used by KnowledgeManager
        // participates in reverse subject verification.
        const isSupportedStyle = allowedStyles.some(style =>
          relation.startsWith(`not_${style}_`)
        );
        if (!isSupportedStyle) continue;
      }

      mapSet(relationBucket(byRelation, relation), lookupLabel).add(sourceId);
      indexedEntries++;
    }
  }

  const usesRelationVersion = Number.isSafeInteger(graph?.relationVersion);
  return {
    byRelation,
    sourceNodeCount,
    edgeCount,
    indexedEntries,
    generationKind: usesRelationVersion ? "relationVersion" : "graphVersion",
    relationVersion: usesRelationVersion ? graph.relationVersion : null,
    graphVersion: usesRelationVersion ? null : (Number.isSafeInteger(graph?.version) ? graph.version : null),
    negativeStyles: allowedStyles,
    normalize,
    sourceOrder,
  };
}

export function isReverseTypedRelationIndexCurrent(index, graph) {
  if (index?.generationKind === "relationVersion") {
    return Number.isSafeInteger(index.relationVersion) &&
      Number.isSafeInteger(graph?.relationVersion) &&
      index.relationVersion === graph.relationVersion;
  }
  return Number.isSafeInteger(index?.graphVersion) &&
    Number.isSafeInteger(graph?.version) &&
    index.graphVersion === graph.version;
}

export function getReverseSubjectCandidateIds(index, verbs, objectCandidates) {
  const result = new Set();
  if (!index?.byRelation || !Array.isArray(verbs) || !objectCandidates) return result;

  const objects = objectCandidates instanceof Set
    ? objectCandidates
    : new Set(objectCandidates);

  for (const verb of verbs) {
    const normalize = index.normalize || normalizeReverseIndexLabel;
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
  if (sourceOrder instanceof Map) {
    const orderedIds = Array.from(result);
    orderedIds.sort((left, right) =>
      (sourceOrder.get(left) ?? Number.MAX_SAFE_INTEGER) -
      (sourceOrder.get(right) ?? Number.MAX_SAFE_INTEGER)
    );
    return new Set(orderedIds);
  }
  return result;
}
