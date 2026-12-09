/**
 * Ground required arguments for specialist tools selected by semantic retrieval.
 * Return null when the user has not supplied enough information to safely execute.
 */
function cleanPhrase(value) {
  return String(value || "")
    .replace(/^[\s"']+|[\s"']+$/g, "")
    .replace(/[.!?;,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:the|a|an)\s+/i, "");
}

function firstCapture(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    const value = cleanPhrase(match && match[1]);
    if (value) return value;
  }
  return null;
}

export function groundToolArguments(tool, description) {
  const text = typeof description === "string" ? description.trim() : "";
  if (!text) return null;

  if (tool === "bit_abductive_reason") {
    return firstCapture(text, [
      /\bcause\s+of\s+(?:the|a|an)\s+(.+?)\s+(?:by|while|and then|starting from)\b/i,
      /\bfrom\s+(?:the|a|an)?\s*(.+?)\s+to\s+(?:infer|explain|identify|trace)\b/i,
      /\b(?:effect|outcome|symptom)\s+(?:of|is|was)\s+(?:the|a|an)?\s*(.+?)(?:[.!?;]|$)/i,
      /^(?:a|an|the)\s+(.+?)(?:[.!?;]|$)/i
    ]);
  }

  if (tool === "bit_swarm_delta") {
    return firstCapture(text, [
      /\bknow\s+about\s+(.+?)\s+with\b/i,
      /\bunderstanding\s+of\s+(.+?)\s+(?:with|and\s+(?:the|our|this)\s+(?:local|peer|collective))\b/i,
      /\bunderstanding\s+of\s+(.+?)\s+(?:and|versus)\s+the\s+local\b/i,
      /\bpeer(?:s)?\s+(?:know|knows|understand|understands)\s+about\s+(.+?)(?:[.!?;]|$)/i
    ]);
  }

  if (tool === "bit_recall_memory") {
    return firstCapture(text, [
      /\b(?:explained|laid out|set out|described|mentioned|discussed|said)\s+(?:the\s+)?(.+?)(?:[.!?;]|$)/i,
      /\b(?:about|regarding|concerning)\s+(.+?)(?:[.!?;]|$)/i
    ]);
  }

  if (tool === "plan_adapt") {
    return firstCapture(text, [
      /\b(?:after|because|since|when|due to|in response to)\s+(?:we\s+(?:discovered|found|learned)\s+(?:that\s+)?)?(.+?)(?:[.!?;]|$)/i
    ]) || cleanPhrase(text);
  }

  if (tool === "bit_jaccard") {
    const pair = text.match(/\b(?:concepts?|sets?|representations?)\s+(?:"([^"]+)"|'([^']+)'|([a-z][a-z0-9_-]{1,}))\s+(?:and|&|versus|vs\.?)\s+(?:"([^"]+)"|'([^']+)'|([a-z][a-z0-9_-]{1,}))/i);
    if (!pair) return null;
    const left = cleanPhrase(pair[1] || pair[2] || pair[3]);
    const right = cleanPhrase(pair[4] || pair[5] || pair[6]);
    if (!left || !right || left.toLowerCase() === right.toLowerCase()) return null;
    return left + " | " + right;
  }

  return null;
}

export function requiresGroundedToolArguments(tool) {
  return tool === "bit_abductive_reason" ||
    tool === "bit_swarm_delta" ||
    tool === "bit_jaccard";
}

export function clarificationForTool(tool) {
  const questions = {
    bit_abductive_reason: "Which observed effect should I trace back to its possible causes?",
    bit_swarm_delta: "Which concept should I compare across local and peer knowledge?",
    bit_jaccard: "Which two graph concepts should I compare?"
  };
  return questions[tool] || "What input should I use for this operation?";
}
