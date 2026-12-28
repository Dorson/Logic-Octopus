import { validateToolArguments } from "./ToolArgumentContract.js";

const MIN_GROUNDED_ACTION_CONFIDENCE = 0.8;
const SEMANTIC_FALLBACK_RATIONALE = "Grounded via semantic reranking";
const DEFAULT_FALLBACK_RATIONALE = "Default fallback";

function normalizeVfsPath(path) {
  const value = String(path || "").trim();
  if (!value) return "";
  return value.startsWith("/") ? value : "/" + value;
}

function readPathWasExplicitlyNamed(thought, targetPath) {
  const lower = String(thought || "").toLowerCase();
  const match = lower.match(
    /(?:read|examine|inspect|view|check content of|open file|review)(?:\s+(?:the\s+)?file)?\s+([/\w.-]+)/
  );
  if (!match) return false;

  const named = match[1].trim();
  const normalizedNamed = normalizeVfsPath(named);
  const target = normalizeVfsPath(targetPath);
  if (normalizedNamed === target) return true;

  // ActionStreamEngine deliberately supports these two user-facing aliases.
  if (
    (named === "scratchpad" || named === "scratchpad.txt") &&
    target === "/memory/scratchpad.txt"
  ) return true;
  if (
    (named === "goals" || named === "active.json") &&
    target === "/goals/active.json"
  ) return true;

  return false;
}

function explicitActionRationale(rationale) {
  const value = String(rationale || "");
  return Boolean(
    value &&
    !value.startsWith(SEMANTIC_FALLBACK_RATIONALE) &&
    !value.startsWith(DEFAULT_FALLBACK_RATIONALE)
  );
}

function validateVfsProposal({ toolName, args, thought, availableVfsPaths }) {
  const value = String(args || "").trim();
  const existingPaths = availableVfsPaths instanceof Set
    ? availableVfsPaths
    : new Set(Array.isArray(availableVfsPaths) ? availableVfsPaths : []);

  if (toolName === "fs_read") {
    const target = normalizeVfsPath(value);
    return Boolean(
      target &&
      existingPaths.has(target) &&
      readPathWasExplicitlyNamed(thought, target)
    );
  }

  if (toolName === "fs_list") {
    // Listing is permitted only when the generated thought explicitly asks
    // to inspect a directory. Generic analogy text must not open the VFS.
    return /(?:list|catalog|explore directory|show files|find files in)/i.test(thought) &&
      Boolean(value.startsWith("/"));
  }

  if (toolName === "fs_write" || toolName === "fs_append") {
    const separator = value.indexOf("|");
    if (separator <= 0 || !value.slice(separator + 1).trim()) return false;
    const target = normalizeVfsPath(value.slice(0, separator));
    return Boolean(target && String(thought || "").includes(target));
  }

  return false;
}

/**
 * Converts an autonomous thought into an executable tool proposal only when
 * ActionStreamEngine can ground an explicit operation. Semantic proximity to
 * a tool description is not an executable intent or an argument source.
 *
 * Filesystem reads require an explicitly named, existing VFS path. The
 * function is pure apart from the supplied ActionStreamEngine call and does
 * not enqueue or execute the returned action.
 */
export function groundAutonomousThoughtAction({
  thought,
  actionStream,
  registry,
  availableVfsPaths = [],
}) {
  if (
    typeof thought !== "string" ||
    !thought.trim() ||
    !actionStream ||
    typeof actionStream.groundGoalToAction !== "function" ||
    !registry ||
    typeof registry.get !== "function"
  ) {
    return null;
  }

  let proposal;
  try {
    proposal = actionStream.groundGoalToAction(thought);
  } catch {
    return null;
  }

  if (
    !proposal ||
    typeof proposal.tool !== "string" ||
    !proposal.tool ||
    proposal.tool.startsWith("bit_") ||
    proposal.tool === "env_explore" ||
    !Number.isFinite(proposal.confidence) ||
    proposal.confidence < MIN_GROUNDED_ACTION_CONFIDENCE ||
    !explicitActionRationale(proposal.rationale)
  ) {
    return null;
  }

  const tool = registry.get(proposal.tool);
  if (!tool) return null;

  const args = proposal.args === null || proposal.args === undefined
    ? ""
    : String(proposal.args);
  if (!validateToolArguments(tool, args).valid) return null;

  if (
    proposal.tool === "fs_read" ||
    proposal.tool === "fs_list" ||
    proposal.tool === "fs_write" ||
    proposal.tool === "fs_append"
  ) {
    if (!validateVfsProposal({
      toolName: proposal.tool,
      args,
      thought,
      availableVfsPaths,
    })) {
      return null;
    }
  }

  return {
    tool: proposal.tool,
    args,
    confidence: proposal.confidence,
    rationale: proposal.rationale,
  };
}
