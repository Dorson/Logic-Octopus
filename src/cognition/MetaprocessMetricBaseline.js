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
  metricsOwner._lastGraphVersion = graphVersion;
  metricsOwner._lastEntropyVersion = graphVersion;
  metricsOwner._metricBaselineInitialized = true;
  return true;
}
