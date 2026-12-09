/**
 * Select the write semantics for a single persistence request.
 * Saving/storing is a replacement operation; only an explicit append request
 * may select fs_append. A later persistence command wins over earlier terms
 * in the research query (e.g. "research append-only logs, then save notes").
 *
 * Commands must appear at the start of a clause or after a coordinator; a
 * descriptive mention such as "how to append logs" is not a save instruction.
 */
export function resolvePersistenceTool(description) {
  if (typeof description !== "string" || !description.trim()) return null;

  const matches = [...description.matchAll(
    /(?:^|[,;.!?]\s*|\b(?:and|then|finally)\s+)(save|write|append|store)\b/gi
  )];
  if (matches.length === 0) return null;

  const verb = matches[matches.length - 1][1].toLowerCase();
  return verb === "append" ? "fs_append" : "fs_write";
}
