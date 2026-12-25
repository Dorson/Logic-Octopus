/**
 * Prime incremental graph metrics from the first non-empty graph snapshot.
 *
 * The graph is populated asynchronously during boot. The initial shared
 * EnvironmentMapper scan must finish before counting later growth as novelty;
 * counting the restored and mapped graph as newly-created nodes is a false spike.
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

  if (metricsOwner.agent && metricsOwner.agent._environmentMappingReady !== true) {
    return false;
  }

  const nodeCount = graph?.nodes?.size;
  const graphVersion = graph?.version;
  if (!Number.isInteger(nodeCount) || nodeCount <= 0 || !Number.isFinite(graphVersion)) {
    return false;
  }

  metricsOwner.lastNodeCount = nodeCount;
  metricsOwner._metricBaselineInitialized = true;
  metricsOwner._metricBaselineInitializedAt =
    typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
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
