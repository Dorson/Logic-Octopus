/**
 * Bounded idempotency window for completed inquiry outcomes.
 * Outcome IDs identify executions, not concepts: distinct executions about the
 * same premise must remain independent observations.
 */
export class BoundedOutcomeDeduper {
  constructor(limit = 2048) {
    this.limit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 2048;
    this.ids = new Set();
  }

  /**
   * Returns true for a replay; otherwise remembers a non-empty ID and returns false.
   * Missing IDs preserve compatibility with external legacy callers.
   * @param {string} outcomeId
   * @returns {boolean}
   */
  isDuplicate(outcomeId) {
    if (typeof outcomeId !== "string" || outcomeId.trim().length === 0) return false;
    const id = outcomeId.trim();
    if (this.ids.has(id)) return true;
    this.ids.add(id);
    if (this.ids.size > this.limit) {
      this.ids.delete(this.ids.values().next().value);
    }
    return false;
  }

  clear() {
    this.ids.clear();
  }
}
