/**
 * Prime incremental graph metrics from the first non-empty graph snapshot.
 *
 * The graph is populated asynchronously during boot. Counting its entire
 * persisted contents as newly-created nodes would create a false novelty spike.
 * This helper is idempotent and leaves an empty/unready graph unprimed.
 *
 * @param {object} metricsOwner MetaprocessController instance.
 * @param {{ nodes?: { size?: number }, version?: number }} graph
 * @returns {boolean} True only when this call established the baseline.
 */
export function primeGraphMetricBaseline(metricsOwner, graph) {
  if (!metricsOwner || metricsOwner._metricBaselineInitialized === true) {
    return false;
  }

  const nodeCount = graph?.nodes?.size;
  const graphVersion = graph?.version;
  if (!Number.isInteger(nodeCount) || nodeCount <= 0 || !Number.isFinite(graphVersion)) {
    return false;
  }

  metricsOwner.lastNodeCount = nodeCount;
  metricsOwner._metricBaselineInitialized = true;
  return true;
}

/**
 * Density of a simple undirected graph, normalized to [0, 1].
 * Self-loops are not included in the maximum-edge denominator.
 *
 * @param {number} nodeCount
 * @param {number} logicalEdgeCount
 * @returns {number}
 */
export function computeUndirectedGraphDensity(nodeCount, logicalEdgeCount) {
  if (
    !Number.isSafeInteger(nodeCount) ||
    nodeCount < 2 ||
    !Number.isFinite(logicalEdgeCount) ||
    logicalEdgeCount < 0
  ) {
    return 0;
  }
  const maximumEdges = (nodeCount * (nodeCount - 1)) / 2;
  return Math.max(0, Math.min(1, logicalEdgeCount / maximumEdges));
}


/**
 * Normalize a non-negative change count against a square-root population scale.
 * This is a bounded affective stimulus, not a truth or intelligence score.
 *
 * @param {number} changeCount
 * @param {number} populationCount
 * @returns {number}
 */
export function computeStandardizedAffectiveNovelty(changeCount, populationCount) {
  if (!Number.isFinite(changeCount) || changeCount <= 0) return 0;
  const population = Number.isFinite(populationCount)
    ? Math.max(1, populationCount)
    : 1;
  return Math.max(0, Math.min(1, changeCount / Math.sqrt(population)));
}

/**
 * Decay a novelty pulse by wall-clock age. The 30-second half-life matches
 * one complete four-phase metaprocess metric cycle in the production scheduler.
 *
 * @param {number} value
 * @param {number} elapsedMs
 * @param {number} [halfLifeMs]
 * @returns {number}
 */
export function decayAffectiveNovelty(value, elapsedMs, halfLifeMs = 30_000) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (!Number.isFinite(halfLifeMs) || halfLifeMs <= 0) return 0;
  const age = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  return Math.max(0, Math.min(1, value * Math.pow(0.5, age / halfLifeMs)));
}
