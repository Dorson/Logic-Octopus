/**
 * Passive, read-only snapshot of current runtime health.
 *
 * This module deliberately avoids graph/VFS writes, event publication, network
 * access, and scheduled diagnostics. Detailed regression tests belong in
 * experiments/ and are executed by developers or CI, not by the live agent.
 */

const finiteOrNull = (value) => Number.isFinite(value) ? Number(value) : null;

export function collectRuntimeHealthSnapshot(agent) {
  const capturedAt = new Date().toISOString();
  if (!agent || typeof agent !== "object") {
    return {
      capturedAt,
      readOnly: true,
      status: "unavailable",
      warnings: ["AGENT_UNAVAILABLE"],
      graphNodeCount: null,
      workingMemoryBufferLength: null,
      metrics: {},
    };
  }

  const graphNodeCount = Number.isSafeInteger(agent.graph?.nodes?.size)
    ? agent.graph.nodes.size
    : null;
  const workingMemoryBufferLength = Number.isSafeInteger(
    agent.metaprocess?.workingMemoryBuffer?.length
  )
    ? agent.metaprocess.workingMemoryBuffer.length
    : null;

  const meta = agent.metaprocess?.metrics || {};
  const metrics = {
    entropy: finiteOrNull(meta.entropy ?? agent.entropy),
    coherence: finiteOrNull(meta.coherence ?? agent.coherence),
    novelty: finiteOrNull(meta.novelty),
    curiosity: finiteOrNull(meta.curiosity ?? agent.curiosity),
    load: finiteOrNull(meta.load),
    efficiency: finiteOrNull(meta.efficiency),
    surprise: finiteOrNull(meta.surprise),
    density: finiteOrNull(meta.density),
    energy: finiteOrNull(agent.energy),
    fitness: finiteOrNull(agent.fitness),
    wisdom: finiteOrNull(agent.wisdomScore),
    boredom: finiteOrNull(agent.boredom),
  };

  const warnings = [];
  if (graphNodeCount !== null && graphNodeCount > 50_000) {
    warnings.push("GRAPH_NODE_LIMIT_EXCEEDED");
  }
  if (workingMemoryBufferLength !== null && workingMemoryBufferLength > 5_000) {
    warnings.push("WORKING_MEMORY_BUFFER_HIGH");
  }
  if (metrics.load !== null && metrics.load > 0.95) {
    warnings.push("COGNITIVE_LOAD_HIGH");
  }
  if (metrics.entropy !== null && metrics.entropy > 0.95) {
    warnings.push("ENTROPY_HIGH");
  }
  if (metrics.efficiency !== null && metrics.efficiency < 0.1 &&
      metrics.load !== null && metrics.load > 0.5) {
    warnings.push("LOW_EFFICIENCY_UNDER_LOAD");
  }

  const requiredStateAvailable =
    graphNodeCount !== null &&
    metrics.entropy !== null &&
    metrics.load !== null;

  return {
    capturedAt,
    readOnly: true,
    status: warnings.length ? "warning" : requiredStateAvailable ? "healthy" : "partial",
    graphNodeCount,
    workingMemoryBufferLength,
    metrics,
    warnings,
  };
}
