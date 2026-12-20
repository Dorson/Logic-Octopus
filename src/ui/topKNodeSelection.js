import { MinHeap } from "../core/structs.js";

function finiteScore(value) {
  return Number.isFinite(value) ? value : 0;
}

// Positive means left is ranked ahead of right. Insertion order is the final
// tie-breaker so repeated renders of unchanged data remain deterministic.
function compareRank(left, right) {
  if (left.activation !== right.activation) {
    return left.activation - right.activation;
  }
  if (left.belief !== right.belief) {
    return left.belief - right.belief;
  }
  if (left.isCore !== right.isCore) {
    return Number(left.isCore) - Number(right.isCore);
  }
  return right.order - left.order;
}

/**
 * Select a globally ranked, bounded node sample for the Lattice display.
 *
 * Map candidates preserve the old inclusion contract:
 * - activeNodeIds are included even if below thresholds;
 * - otherwise a node is eligible when act > minActivation, blf > minBelief,
 *   or isCore is true.
 *
 * Array input preserves the old array path: every supplied node is eligible.
 * Selection costs O(N log K) time and O(K) retained candidate memory.
 */
export function selectTopKNodeSample(nodes, {
  limit = 150,
  activeNodeIds = null,
  minActivation = 0.1,
  minBelief = 0.8,
} = {}) {
  const capacity = Number.isSafeInteger(limit)
    ? Math.max(0, Math.min(10_000, limit))
    : 150;
  const activeIds = activeNodeIds instanceof Set ? activeNodeIds : null;
  const isMap = nodes instanceof Map;
  const isArray = Array.isArray(nodes);

  if ((!isMap && !isArray) || capacity === 0) {
    return {
      nodes: [],
      scannedNodes: 0,
      eligibleNodes: 0,
      selectedNodes: 0,
      retainedCandidates: 0,
      peakHeapSize: 0,
      limit: capacity,
    };
  }

  const heap = new MinHeap(compareRank);
  let scannedNodes = 0;
  let eligibleNodes = 0;
  let peakHeapSize = 0;
  let order = 0;

  const entries = isMap ? nodes.entries() : nodes.entries();
  for (const [key, node] of entries) {
    scannedNodes++;
    const currentOrder = order++;

    if (!node || typeof node !== "object") continue;

    const activation = finiteScore(node.act);
    const belief = finiteScore(node.blf);
    const isActive = isMap && activeIds?.has(key) === true;
    const eligible = isArray
      ? true
      : isActive || activation > minActivation || belief > minBelief || node.isCore === true;

    if (!eligible) continue;
    eligibleNodes++;

    const candidate = {
      node,
      activation,
      belief,
      isCore: node.isCore === true,
      order: currentOrder,
    };

    if (heap.size() < capacity) {
      heap.push(candidate);
      peakHeapSize = Math.max(peakHeapSize, heap.size());
      continue;
    }

    const currentWorst = heap.peek();
    if (currentWorst && compareRank(candidate, currentWorst) > 0) {
      heap.pop();
      heap.push(candidate);
    }
  }

  const selected = [];
  while (!heap.isEmpty()) selected.push(heap.pop());
  selected.reverse();

  return {
    nodes: selected.map(candidate => candidate.node),
    scannedNodes,
    eligibleNodes,
    selectedNodes: selected.length,
    retainedCandidates: selected.length,
    peakHeapSize,
    limit: capacity,
  };
}
