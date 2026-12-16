export const INGEST_PROVENANCE = Object.freeze({
  USER_INPUT: "user_input",
  WORLD_FACT: "world_fact",
  SYSTEM_TELEMETRY: "system_telemetry",
  INTERNAL_SYNTHETIC: "internal_synthetic",
});

export const TELEMETRY_TOOLS = new Set([
  "env_explore",
  "fs_list",
  "fs_read",
  "fs_write",
  "fs_append",
  "self_test_run",
  "UI_inspect",
  "browser_audit",
  "bit_sensory_sweep",
  "bit_browser_audit",
  "bit_cluster",
  "bit_infer",
  "bit_inner_monologue",
  "bit_generate_hypothesis",
  "synthesize_tool",
]);

// Only these tools return content with an external-source provenance path.
// Every other tool result is an operational outcome or internal computation,
// not an observation of external-world facts.
const WORLD_FACT_SOURCE_TOOLS = new Set(["web_search", "web_fetch"]);

export function canIngestWorldFactsFromTool(tool, options = {}) {
  if (!tool || options?.telemetryOnly) return false;
  return WORLD_FACT_SOURCE_TOOLS.has(tool) && !TELEMETRY_TOOLS.has(tool);
}

const BOILERPLATE_PHRASE_RE =
  "(?:memory consolidation gates|state-space trajectories|causal dependency bindings|epistemic boundary conditions|semantic graph invariants|operational constraints|structural coherence|logical inconsistencies|epistemic variance|hyperdimensional topology|semantic boundaries|causal transition paths|conceptual noise|canonical invariants|entropic variables|stochastic priors|cross-domain mappings|testable hypotheses|cognitive workspace|semantic topology|contextual dynamics|inferential dependencies|structural implications|operational boundaries)";

const LEADING_GOAL_VERB_RE =
  "(?:synthesize|integrate|reconcile|harmonize|consolidate|assimilate|compress|refine|perturb|generalize|investigate|evaluate|analyze|examine|explore|mitigate|stabilize|fortify|verify|search|find out about|research|look up|inquire on|discover|map|resolve)";

const TELEMETRY_ENVELOPE_RE =
  /^(?:Observation from (?:env_explore|fs_list|fs_read|fs_write|fs_append|self_test_run|ui_inspect|browser_audit|spontaneous action)|Browser Audit of \[|Failed to achieve goal:|Tool \[[^\]]+\] (?:successfully synthesized|test succeeded|synthesis failed)|Executed \[[^\]]+\] with args \[)/i;

const MULTI_LINE_HOST_TELEMETRY_RE =
  /(?:^|\n)\s*(?:Time:\s*\d{4}-\d{2}-\d{2}T|UserAgent:\s*Mozilla\/|Memory Limit:|Swarm Peers:\s*\d+|Graph Nodes:\s*\d+|VFS Files:\s*\d+)/i;

const SYNTHETIC_GOAL_BOILERPLATE_RE = new RegExp(
  `^(?:${LEADING_GOAL_VERB_RE})\\s+(?:the\\s+)?${BOILERPLATE_PHRASE_RE}\\s+(?:for|within|across)\\s+`,
  "i"
);

const TEMPLATE_STRIP_RE = new RegExp(
  `^(?:${LEADING_GOAL_VERB_RE})\\s+(?:(?:the|a|an)\\s+)?(?:${BOILERPLATE_PHRASE_RE}\\s+(?:for|within|across)\\s+)?`,
  "i"
);

const STOP_TOKENS = new Set([
  "the", "a", "an", "for", "within", "across", "regarding", "about", "on", "in",
  "of", "to", "from", "with", "by", "and", "or", "is", "are", "was", "were",
  "be", "been", "being", "that", "this", "these", "those", "it", "its", "as",
  "into", "through", "between", "fallback", "information", "knowledge", "web",
  "search", "topic", "goal", "concept", "conceptual", "analogy", "analogies",
  "isomorphic", "isomorphic_analogy", "isomorphic_analogies", "category_functor",
]);

export function isTelemetryPayload(txt, options = {}) {
  const provenance = options && typeof options === "object" ? options.provenance : null;
  if (
    provenance === INGEST_PROVENANCE.SYSTEM_TELEMETRY ||
    provenance === INGEST_PROVENANCE.INTERNAL_SYNTHETIC ||
    provenance === "internal_telemetry" ||
    provenance === "internal_synthetic"
  ) {
    return true;
  }
  if (
    provenance === INGEST_PROVENANCE.USER_INPUT ||
    provenance === INGEST_PROVENANCE.WORLD_FACT
  ) {
    return false;
  }
  if (!txt || typeof txt !== "string") return false;
  const trimmed = txt.trim();
  if (!trimmed) return false;
  if (TELEMETRY_ENVELOPE_RE.test(trimmed)) return true;

  // Require structured multi-field telemetry markers so normal user prose mentioning browser terms passes through
  if (MULTI_LINE_HOST_TELEMETRY_RE.test(trimmed)) {
    let markers = 0;
    if (/(?:^|\n)\s*Time:\s*\d{4}-\d{2}-\d{2}T/i.test(trimmed)) markers++;
    if (/(?:^|\n)\s*UserAgent:\s*/i.test(trimmed)) markers++;
    if (/(?:^|\n)\s*Memory Limit:\s*/i.test(trimmed)) markers++;
    if (/(?:^|\n)\s*VFS Files:\s*\d+/i.test(trimmed)) markers++;
    if (/(?:^|\n)\s*Swarm Peers:\s*\d+/i.test(trimmed)) markers++;
    if (/(?:^|\n)\s*Graph Nodes:\s*\d+/i.test(trimmed)) markers++;
    if (markers >= 2) return true;
  }

  return false;
}

export function isSyntheticGoalBoilerplate(desc) {
  if (!desc || typeof desc !== "string") return false;
  const trimmed = desc.trim();
  return (
    SYNTHETIC_GOAL_BOILERPLATE_RE.test(trimmed) ||
    /^(?:Topological Betti-1 Void Exploration:\s*)?Explore logical context for\b/i.test(trimmed) ||
    /^Analyze conceptual analogy:/i.test(trimmed) ||
    /^Compare and verify (?:SYNERGY|CONTRADICTION) between\b/i.test(trimmed)
  );
}

export function extractWorldFactsFromToolResult(tool, resStr) {
  if (!resStr || typeof resStr !== "string") return "";
  if (!WORLD_FACT_SOURCE_TOOLS.has(tool)) return "";

  const lines = resStr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const facts = [];
  for (const line of lines) {
    if (/^\[Search Results for\b/i.test(line)) continue;
    if (/^-?\s*\[(?:Internal Graph Knowledge|VFS Storage Files)\]:/i.test(line)) continue;
    if (/^No direct matches found in knowledge graph/i.test(line)) continue;
    if (/^(?:Search Error|Fetch Error|HTTP Error|Error|Fault):/i.test(line)) continue;

    let cleaned = line
      .replace(/^-?\s*\[Wikipedia\]\s*/i, "")
      .replace(/\(https?:\/\/[^)]+\)/g, "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/^"([^"]+)":\s*/, "$1: ")
      .replace(/\s+/g, " ")
      .trim();

    if (!cleaned || /:\s*Article entry\.?$/i.test(cleaned)) continue;
    facts.push(cleaned);
  }

  return facts.join(". ").slice(0, 300).trim();
}

export function extractCanonicalTopic(text) {
  if (!text || typeof text !== "string") return "";
  let s = text.trim();
  if (!s) return "";

  const fallbackMatch = s.match(/fallback information on\s+"([^"]+)"/i);
  if (fallbackMatch && fallbackMatch[1]) {
    s = fallbackMatch[1].trim();
  }

  s = s
    .replace(/^Advance goal:\s*/i, "")
    .replace(/^Retry:\s*/i, "")
    .replace(/^Topological Betti-1 Void Exploration:\s*/i, "")
    .replace(/^Explore logical context for\s+/i, "")
    .replace(/^Explore conceptual gap\s*:?\s*/i, "")
    .replace(/^Analyze conceptual analogy\s*:?\s*/i, "")
    .replace(/^Analyze concept\s*:?\s*/i, "")
    .replace(/^Empirically test hypothesis\s*:?\s*/i, "")
    .replace(/^Compare and verify (?:SYNERGY|CONTRADICTION) between\s+/i, "")
    .replace(/^Search web knowledge for(?:\s+fallback information on)?\s*/i, "")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/["'`]+/g, " ")
    .replace(/\b(?:isomorphic_analog(?:y|ies)|category_functor|corresponds?_to)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  s = s.replace(TEMPLATE_STRIP_RE, "").trim();
  s = s.replace(/^(?:for|within|across|regarding|about|on|of|the|a|an)\s+/i, "").trim();
  s = s.replace(/[.,!?;:]+$/g, "").trim();

  const words = s
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .filter((w) => w.length > 2 && !STOP_TOKENS.has(w) && !w.includes("_"));

  if (words.length === 0) return s.toLowerCase().slice(0, 60).trim();
  return words.slice(0, 3).join(" ");
}


/**
 * Extracts a mask-hierarchy operand only when the goal explicitly names both
 * the operation and its target. Generic topic extraction is intentionally not
 * used here: a plausible-looking noun phrase is not proof of user intent.
 */
export function extractMaskHierarchyQuery(text) {
  if (typeof text !== "string" || !text.trim()) return "";
  const source = text.trim();
  const patterns = [
    /\\b(?:apply|use|run|execute)\\s+(?:the\\s+)?(?:(?:multi[-\\s]?layer)\\s+)?mask(?:\\s+hierarchy)?\\s+to\\s+filter\\s+(.+?)\\s*$/i,
    /\\b(?:apply|use|run|execute)\\s+(?:the\\s+)?(?:(?:multi[-\\s]?layer)\\s+)?mask(?:\\s+hierarchy)?\\s+(?:to|on|for)\\s+(.+?)\\s*$/i,
    /\\bfilter\\s+(.+?)\\s+(?:with|using)\\s+(?:the\\s+)?(?:(?:multi[-\\s]?layer)\\s+)?mask(?:\\s+hierarchy)?\\b/i
  ];
  let match = null;
  for (const pattern of patterns) {
    match = source.match(pattern);
    if (match?.[1]) break;
  }
  if (!match?.[1]) return "";
  const query = match[1]
    .replace(/^[\\s"'\x60[\\]()]+/, "")
    .replace(/[\\s"'\x60[\\]().,!?;:]+$/, "")
    .replace(/\\s+/g, " ")
    .trim();
  if (query.length < 3) return "";
  if (/^(?:the|a|an|this|that|it|something|anything|everything)$/i.test(query)) return "";
  return query.slice(0, 200);
}
