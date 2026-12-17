import { bus } from "../bus.js";

/**
 * Canonical mutation point for the Auto Actions UI counter.
 * Every execution path must update the model counter and publish the same
 * immediate event so the UI does not wait for the next periodic metrics tick.
 *
 * @param {object|null|undefined} agent
 * @param {string} source
 * @returns {number|null}
 */
export function recordAutomatedAction(agent, source = "unknown") {
  if (!agent || typeof agent !== "object") return null;

  const previous = Number.isSafeInteger(agent.autoActCount) && agent.autoActCount >= 0
    ? agent.autoActCount
    : 0;
  const next = previous >= Number.MAX_SAFE_INTEGER
    ? Number.MAX_SAFE_INTEGER
    : previous + 1;

  agent.autoActCount = next;
  bus.emit("SYS_ACTION_COUNTER", {
    count: next,
    source: String(source || "unknown"),
  });
  return next;
}
