import { SDR } from "../core/structs.js";

/**
 * Send a newly stored goal to the peer cortexes.
 *
 * Call only after duplicate-goal detection and goal-capacity eviction have
 * completed. A duplicate or immediately evicted candidate must not trigger a
 * new peer review.
 */
export function notifyCortexesForStoredGoal(agent, goal) {
  if (!goal || !goal.sdr || typeof goal.desc !== "string" || !goal.desc.trim()) {
    return false;
  }
  const engine = agent?.cognition?.interplayEngine;
  if (!engine || typeof engine.proposeThought !== "function") return false;

  const description = goal.desc.replace(/^(?:proposing\s+goal\s*:\s*)+/i, "").trim();
  try {
    const proposal = engine.proposeThought(goal.sdr, "GoalManager", description);
    Promise.resolve(proposal)
      .then((consensusResult) => {
        if (consensusResult && consensusResult.sdr) {
          SDR.release(consensusResult.sdr);
        }
      })
      .catch(() => {});
    return true;
  } catch {
    return false;
  }
}
