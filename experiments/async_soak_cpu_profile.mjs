/**
 * Summarizes a Chromium CDP CPU profile without retaining the full profile.
 * The renderer can be unresponsive to page.evaluate while CDP still returns
 * the sampled JavaScript stacks from its profiler thread.
 *
 * @param {object} profile CDP Profiler.stop profile payload
 * @param {{topFrames?:number,topStacks?:number,maxDepth?:number}} options
 */
export function summarizeCpuProfile(profile, options = {}) {
  const topFrames = Math.max(1, Math.min(100, options.topFrames || 25));
  const topStacks = Math.max(1, Math.min(100, options.topStacks || 30));
  const maxDepth = Math.max(2, Math.min(24, options.maxDepth || 10));
  const nodes = Array.isArray(profile?.nodes) ? profile.nodes : [];
  const samples = Array.isArray(profile?.samples) ? profile.samples : [];
  const timeDeltas = Array.isArray(profile?.timeDeltas) ? profile.timeDeltas : [];
  const byId = new Map(nodes.map(node => [node.id, node]));
  // CDP CPUProfile nodes expose parentage through child-id lists, not a
  // parent property on each node. Build the reverse map once for sampled stacks.
  const parentById = new Map();
  for (const node of nodes) {
    for (const childId of Array.isArray(node.children) ? node.children : []) {
      parentById.set(childId, node.id);
    }
  }
  const frameStats = new Map();
  const stackStats = new Map();
  let totalSampledTimeUs = 0;

  for (let index = 0; index < samples.length; index++) {
    const nodeId = samples[index];
    const deltaUs = Number.isFinite(timeDeltas[index]) ? Math.max(0, timeDeltas[index]) : 0;
    totalSampledTimeUs += deltaUs;
    const node = byId.get(nodeId);
    if (!node) continue;

    const frame = node.callFrame || {};
    const functionName = frame.functionName || "(anonymous)";
    const url = frame.url || "(native)";
    const lineNumber = Number.isInteger(frame.lineNumber) ? frame.lineNumber + 1 : null;
    const frameKey = [url, functionName, lineNumber].join("|");
    const currentFrame = frameStats.get(frameKey) || {
      functionName, url, lineNumber, sampleCount: 0, selfTimeMs: 0,
    };
    currentFrame.sampleCount++;
    currentFrame.selfTimeMs += deltaUs / 1000;
    frameStats.set(frameKey, currentFrame);

    const chain = [];
    let cursor = node;
    let guard = 0;
    while (cursor && guard++ < maxDepth) {
      const current = cursor.callFrame || {};
      chain.push({
        functionName: current.functionName || "(anonymous)",
        url: current.url || "(native)",
        lineNumber: Number.isInteger(current.lineNumber) ? current.lineNumber + 1 : null,
      });
      const parentId = parentById.get(cursor.id);
      cursor = parentId === undefined ? null : byId.get(parentId);
    }
    chain.reverse();
    const stackKey = chain.map(item =>
      `${item.functionName}@${item.url}:${item.lineNumber ?? "?"}`
    ).join(" <- ");
    const stack = stackStats.get(stackKey) || {
      stack: chain, sampleCount: 0, selfTimeMs: 0,
    };
    stack.sampleCount++;
    stack.selfTimeMs += deltaUs / 1000;
    stackStats.set(stackKey, stack);
  }

  const sortStats = values => values
    .map(item => ({ ...item, selfTimeMs: Number(item.selfTimeMs.toFixed(2)) }))
    .sort((a, b) => b.selfTimeMs - a.selfTimeMs || b.sampleCount - a.sampleCount);

  const durationMs = Number.isFinite(profile?.startTime) && Number.isFinite(profile?.endTime)
    ? Math.max(0, (profile.endTime - profile.startTime) / 1000)
    : null;

  return {
    durationMs: durationMs === null ? null : Number(durationMs.toFixed(1)),
    sampleCount: samples.length,
    totalSampledTimeMs: Number((totalSampledTimeUs / 1000).toFixed(2)),
    topSelfFrames: sortStats([...frameStats.values()]).slice(0, topFrames),
    topStacks: sortStats([...stackStats.values()]).slice(0, topStacks),
  };
}


/**
 * Extracts a bounded, serializable synchronous and async call stack from a
 * Chrome DevTools Protocol Debugger.paused event.
 *
 * @param {object} paused CDP Debugger.paused payload
 * @param {{maxFrames?:number,maxAsyncDepth?:number,maxAsyncFrames?:number}} options
 */
export function summarizeDebuggerPause(paused, options = {}) {
  const maxFrames = Math.max(1, Math.min(100, options.maxFrames || 40));
  const maxAsyncDepth = Math.max(0, Math.min(12, options.maxAsyncDepth ?? 4));
  const maxAsyncFrames = Math.max(1, Math.min(40, options.maxAsyncFrames || 12));

  const summarizeFrame = (frame) => {
    const location = frame?.location || frame?.functionLocation || {};
    return {
      functionName: frame?.functionName || "(anonymous)",
      url: frame?.url || "(native or unresolved script)",
      lineNumber: Number.isInteger(location.lineNumber) ? location.lineNumber + 1 : null,
      columnNumber: Number.isInteger(location.columnNumber) ? location.columnNumber + 1 : null,
    };
  };

  const summarizeAsync = (trace, depth = 0) => {
    if (!trace || depth >= maxAsyncDepth) return null;
    return {
      description: trace.description || null,
      callFrames: (Array.isArray(trace.callFrames) ? trace.callFrames : [])
        .slice(0, maxAsyncFrames)
        .map(summarizeFrame),
      parent: summarizeAsync(trace.parent, depth + 1),
    };
  };

  return {
    reason: String(paused?.reason || "unknown"),
    data: paused?.data && typeof paused.data === "object" ? paused.data : null,
    hitBreakpoints: Array.isArray(paused?.hitBreakpoints) ? paused.hitBreakpoints.slice(0, 20) : [],
    callFrames: (Array.isArray(paused?.callFrames) ? paused.callFrames : [])
      .slice(0, maxFrames)
      .map(summarizeFrame),
    asyncStackTrace: summarizeAsync(paused?.asyncStackTrace),
    asyncStackTraceId: paused?.asyncStackTraceId
      ? {
          id: String(paused.asyncStackTraceId.id || ""),
          debuggerId: String(paused.asyncStackTraceId.debuggerId || ""),
        }
      : null,
  };
}
