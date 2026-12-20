const NEGATIVE_STYLES_LONGEST_FIRST = Object.freeze([
  "modal_copula",
  "copula",
  "never",
  "modal",
  "do",
]);

function relationBucket(index, relation) {
  let bucket = index.get(relation);
  if (!bucket) {
    bucket = new Map();
    index.set(relation, bucket);
  }
  return bucket;
}

function sourceIdBucket(relationMap, objectLabel) {
  let sourceIds = relationMap.get(objectLabel);
  if (!sourceIds) {
    sourceIds = [];
    relationMap.set(objectLabel, sourceIds);
  }
  return sourceIds;
}

function resolveNegativeObject(relation, targetLabel, normalize) {
  for (const style of NEGATIVE_STYLES_LONGEST_FIRST) {
    const relationPrefix = `not_${style}_`;
    if (!relation.startsWith(relationPrefix)) continue;

    const verb = relation.slice(relationPrefix.length);
    if (!verb) return null;

    const payloadPrefix = `fact_negation:${style}:${verb}:`;
    if (!targetLabel.startsWith(payloadPrefix)) return null;

    const scope = targetLabel.slice(payloadPrefix.length);
    const separator = scope.indexOf("|");
    const object = separator >= 0 ? scope.slice(0, separator) : scope;

    // KnowledgeManager normalizes the entire bundle label before extracting
    // the object. Preserve this resulting substring exactly; do not strip
    // articles a second time.
    return object || null;
  }
  return null;
}

/**
 * Build a read-only reverse lookup snapshot for structured-memory SUBJECT
 * questions. The caller owns invalidation and must rebuild when the graph's
 * relationVersion or nodes Map identity changes.
 *
 * Map shape:
 *   relation -> normalized object label -> ordered source node IDs[]
 *
 * Arrays are used for buckets instead of one Set per object to keep the live
 * graph index compact. Query-time candidate IDs are deduplicated.
 */
export function buildReverseSubjectIndex(graph, normalize, negativeStyles = [
  "do",
  "never",
  "copula",
  "modal",
  "modal_copula",
]) {
  const nodes = graph?.nodes;
  if (!(nodes instanceof Map) || typeof normalize !== "function") {
    return {
      byRelation: new Map(),
      sourceOrder: new Map(),
      sourceNodeCount: 0,
      edgeCount: 0,
      indexedEntryCount: 0,
      relationBucketCount: 0,
      objectBucketCount: 0,
    };
  }

  const allowedNegativeStyles = new Set(negativeStyles);
  const byRelation = new Map();
  const sourceOrder = new Map();
  let order = 0;
  let sourceNodeCount = 0;
  let edgeCount = 0;
  let indexedEntryCount = 0;
  let objectBucketCount = 0;

  for (const [sourceId, node] of nodes.entries()) {
    sourceOrder.set(sourceId, order++);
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

      let objectLabel = targetLabel;
      if (relation.startsWith("not_")) {
        const negativeStyle = NEGATIVE_STYLES_LONGEST_FIRST.find(style =>
          relation.startsWith(`not_${style}_`)
        );
        if (!negativeStyle || !allowedNegativeStyles.has(negativeStyle)) continue;
        objectLabel = resolveNegativeObject(relation, targetLabel, normalize);
        if (!objectLabel) continue;
      }

      const bucket = relationBucket(byRelation, relation);
      let sourceIds = bucket.get(objectLabel);
      if (!sourceIds) {
        sourceIds = [];
        bucket.set(objectLabel, sourceIds);
        objectBucketCount++;
      }
      sourceIds.push(sourceId);
      indexedEntryCount++;
    }
  }

  return {
    byRelation,
    sourceOrder,
    sourceNodeCount,
    edgeCount,
    indexedEntryCount,
    relationBucketCount: byRelation.size,
    objectBucketCount,
  };
}

/**
 * Return source node IDs in original graph Map iteration order, matching the
 * production full scan's first-match and duplicate-subject behavior.
 */
export function getReverseSubjectCandidates(index, verbs, objectCandidates, normalize) {
  if (
    !index?.byRelation ||
    !Array.isArray(verbs) ||
    !objectCandidates ||
    typeof normalize !== "function"
  ) {
    return [];
  }

  const objects = objectCandidates instanceof Set
    ? objectCandidates
    : new Set(objectCandidates);
  const candidateIds = new Set();

  for (const verb of verbs) {
    const relation = normalize(verb);
    if (!relation) continue;

    const positiveBuckets = index.byRelation.get(relation);
    for (const object of objects) {
      const objectLabel = normalize(object);
      if (!objectLabel) continue;

      for (const sourceId of positiveBuckets?.get(objectLabel) || []) {
        candidateIds.add(sourceId);
      }

      for (const style of NEGATIVE_STYLES_LONGEST_FIRST) {
        const negativeBuckets = index.byRelation.get(`not_${style}_${relation}`);
        for (const sourceId of negativeBuckets?.get(objectLabel) || []) {
          candidateIds.add(sourceId);
        }
      }
    }
  }

  const ordered = Array.from(candidateIds);
  const sourceOrder = index.sourceOrder;
  ordered.sort((left, right) =>
    (sourceOrder.get(left) ?? Number.MAX_SAFE_INTEGER) -
    (sourceOrder.get(right) ?? Number.MAX_SAFE_INTEGER)
  );
  return ordered;
}
