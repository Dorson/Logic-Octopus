/**
 * Select the write semantics for a single persistence request.
 * Saving/storing is replacement; only an explicit append command appends.
 * The last actionable persistence verb wins over earlier query terminology.
 */
export function resolvePersistenceTool(description) {
  if (typeof description !== "string" || !description.trim()) return null;

  // Recognize a verb only at a command boundary. Optional polite/request
  // prefixes cover natural prompts without mistaking quoted topic text such
  // as "the phrase 'please save'" for an instruction.
  const commandPrefix = /(?:^|[,;:.!?]\\s*|\\b(?:and|then|finally)\\s+)(?:(?:also|please|kindly|just)\\s+|(?:(?:can|could|would)\\s+you(?:\\s+please)?\\s+)|(?:(?:make\\s+sure|ensure)\\s+to\\s+)){0,3}(save|write|append|store)\\b/gi;
  const matches = [...description.matchAll(commandPrefix)];
  if (matches.length === 0) return null;

  const verb = matches[matches.length - 1][1].toLowerCase();
  return verb === "append" ? "fs_append" : "fs_write";
}
