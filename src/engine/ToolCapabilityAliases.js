/**
 * Capability vocabulary for semantic tool retrieval.
 *
 * Keep these phrases grounded in the registered tool's actual contract.
 * They are indexed alongside tool names, descriptions, argument definitions,
 * and pre/postconditions by ToolForge's BM25 profile search.
 */
export const TOOL_CAPABILITY_ALIASES = Object.freeze({
  bit_abductive_reason: Object.freeze([
    "root cause inference",
    "plausible cause",
    "cause and effect explanation",
    "abductive reasoning",
    "work backward from an effect",
    "causal explanation"
  ]),
  bit_swarm_delta: Object.freeze([
    "peer knowledge difference",
    "distributed knowledge comparison",
    "compare local and remote consensus",
    "other nodes shared knowledge",
    "swarm knowledge delta",
    "peer consensus state"
  ]),
  bit_recall_memory: Object.freeze([
    "past discussion retrieval",
    "recall previous conversations",
    "bring back earlier discussions",
    "episodic memory search",
    "remember project direction",
    "retrieve project history",
    "past meeting retrieval",
    "earlier chat retrieval",
    "retrieve prior conversations",
    "recall previous chats",
    "what the user said in earlier sessions",
    "retrieve product rationale from chat history",
    "find the earlier conversation where a decision was explained",
    "search conversation history for product direction",
    "prior session recall",
    "meeting notes and chat history lookup"
  ]),
  plan_status: Object.freeze([
    "hierarchical task network status",
    "plan progress report",
    "subgoal completion status",
    "expected free energy metrics",
    "long horizon plan state",
    "active task hierarchy progress"
  ]),
  plan_adapt: Object.freeze([
    "replan active subgoals",
    "adapt hierarchical plan",
    "revise dependencies",
    "reorganize tasks after blockers",
    "update plan when prerequisites change",
    "replan around friction",
    "reorder remaining tasks after a prerequisite changes",
    "replan work after prerequisite invalidation",
    "resequence tasks to resolve blockers",
    "replan remaining tasks",
    "adjust task order after dependency changes",
    "revise the active task sequence",
    "change task order when a dependency no longer holds",
    "adapt the plan to a new blocker",
    "reorder the execution plan",
    "update the dependency graph and replan"
  ]),
  bit_structural_bottleneck: Object.freeze([
    "graph bridge detection",
    "articulation point detection",
    "network bottleneck analysis",
    "find cut vertices",
    "identify nodes that disconnect a graph",
    "structural bridge concepts"
  ]),
  bit_jaccard: Object.freeze([
    "jaccard set similarity",
    "intersection over union",
    "set overlap ratio",
    "shared elements divided by combined elements",
    "similarity between two sets",
    "calculate conceptual overlap",
    "jaccard index",
    "ratio of intersection to union",
    "percentage of shared elements among all unique elements",
    "shared elements over total unique elements",
    "commonality divided by combined distinct elements",
    "two set similarity ratio",
    "measure overlap as common elements divided by all distinct elements",
    "intersection union ratio",
    "relative set overlap metric",
    "compute shared versus total set membership"
  ]),
  bit_sensory_sweep: Object.freeze([
    "environment telemetry snapshot",
    "live sensory sweep",
    "survey external inputs",
    "internal state readings",
    "scan incoming signals",
    "environment and system state survey"
  ])
});

/**
 * Build one stable search document from a registered tool's executable contract.
 * The repeated name and argument fields preserve the weighting used by the
 * paired semantic-fallback diagnostic.
 */
export function buildToolSearchProfile(name, tool) {
  const nameText = String(name || "").replace(/[_:]+/g, " ");
  const argText = Array.isArray(tool?.argsDef)
    ? tool.argsDef.map(arg => [
        arg?.name || "",
        arg?.desc || "",
        arg?.type || ""
      ].join(" ")).join(" ")
    : "";
  const conditionText = [
    ...(Array.isArray(tool?.preConditions) ? tool.preConditions : []),
    ...(Array.isArray(tool?.postConditions) ? tool.postConditions : [])
  ].join(" ");
  const aliasText = (TOOL_CAPABILITY_ALIASES[name] || []).join(" ");

  return [
    nameText, nameText, nameText,
    tool?.category || "",
    tool?.desc || "",
    argText, argText,
    conditionText,
    aliasText, aliasText
  ].filter(Boolean).join(" ");
}
