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
  const target = normalizeVfsPath(targetPath);

  // ActionStreamEngine's goal-audit affordance resolves this specific intent
  // to /goals/active.json even when the path is not written in the thought.
  if (
    target === "/goals/active.json" &&
    /\b(?:audit|check|inspect)\s+(?:the\s+)?(?:active\s+and\s+completed\s+)?goals?\b/i.test(lower)
  ) {
    return true;
  }

  const match = lower.match(
    /(?:read|examine|inspect|view|check(?:\s+content\s+of)?|open file|review)(?:\s+(?:the\s+)?file)?\s+([/\w.-]+)/
  );
  if (!match) return false;

  const named = match[1].trim();
  const normalizedNamed = normalizeVfsPath(named);
  if (normalizedNamed === target) return true;

  // ActionStreamEngine deliberately supports these user-facing aliases.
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

function explicitlyNamedDirectory(thought) {
  const text = String(thought || "").trim();
  const pathPatterns = [
    /\b(?:list|catalog)\s+(?:the\s+)?(?:directory|folder|dir)\s+(\/[\w./-]+)/i,
    /\b(?:list|catalog)\s+(\/[\w./-]+)/i,
    /\b(?:explore\s+directory|show\s+files\s+in|find\s+files\s+in)\s+(\/[\w./-]+)/i,
  ];
  for (const pattern of pathPatterns) {
    const match = text.match(pattern);
    if (match?.[1]) return normalizeVfsPath(match[1]).replace(/\/+$/, "") || "/";
  }

  const namedDirectory = text.match(
    /\b(?:list|catalog)\s+(?:the\s+)?([a-z0-9._-]+)\s+(?:directory|folder|dir)\b/i
  );
  if (namedDirectory?.[1]) {
    return normalizeVfsPath(namedDirectory[1]).replace(/\/+$/, "");
  }

  if (/\b(?:list|catalog)\s+(?:the\s+)?root\s+directory\b/i.test(text)) {
    return "/";
  }
  return null;
}

function directoryExistsInVfs(targetPath, existingPaths) {
  const target = normalizeVfsPath(targetPath).replace(/\/+$/, "") || "/";
  if (target === "/") return true;
  const prefix = target + "/";
  for (const path of existingPaths) {
    if (path === target || String(path).startsWith(prefix)) return true;
  }
  return false;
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
    const target = normalizeVfsPath(value).replace(/\/+$/, "") || "/";
    const explicitlyNamedTarget = explicitlyNamedDirectory(thought);
    return Boolean(
      explicitlyNamedTarget &&
      explicitlyNamedTarget === target &&
      directoryExistsInVfs(target, existingPaths)
    );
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

  if (proposal.tool.startsWith("fs_")) {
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
