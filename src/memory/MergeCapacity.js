export const MAX_GRAPH_NODE_DEGREE = 28;

/**
 * Predict the target's outgoing degree after contracting source into target.
 *
 * Mirrors the outgoing-edge accounting used by GraphManager._mergeNodes:
 * - ignore source/target self references;
 * - count each source neighbor once;
 * - do not count neighbors already attached to target;
 * - account for the target -> source backlink becoming a removed self-loop.
 *
 * This is a selection hint, not a replacement for the full merge preflight.
 */
export function projectMergeTargetDegree(target, source) {
  const targetIds = target?.oIds || [];
  const sourceIds = source?.oIds || [];
  const sourceOutgoingSeen = new Set();
  const sourceOutgoing = [];

  for (let i = 0; i < sourceIds.length; i++) {
    const neighborId = sourceIds[i];
    if (neighborId === target.id || neighborId === source.id || sourceOutgoingSeen.has(neighborId)) {
      continue;
    }
    sourceOutgoingSeen.add(neighborId);
    sourceOutgoing.push(neighborId);
  }

  const additionalOutgoing = sourceOutgoing.filter(
    neighborId => !target.oIds?.includes(neighborId)
  ).length;
  const targetHasSourceBacklink = Boolean(target.oIds?.includes(source.id));
  const targetDegreeBefore = target.oIds?.length || 0;
  const targetDegreeAfterSelfLoopRemoval = Math.max(
    0,
    targetDegreeBefore - (targetHasSourceBacklink ? 1 : 0)
  );
  const projectedTargetDegree = targetDegreeAfterSelfLoopRemoval + additionalOutgoing;

  return {
    targetDegreeBefore,
    targetHasSourceBacklink,
    additionalOutgoing,
    projectedTargetDegree,
    maxDegree: MAX_GRAPH_NODE_DEGREE,
    fits: projectedTargetDegree <= MAX_GRAPH_NODE_DEGREE,
  };
}
