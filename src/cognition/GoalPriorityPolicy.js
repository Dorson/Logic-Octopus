export const MAX_GOAL_PRIORITY = 1.0;
export const SUBGOAL_PRIORITY_MARGIN = 0.05;

/**
 * Child goals should be considered ahead of their parent, but hierarchy must
 * not multiply urgency. A bounded margin prevents a 0.72 parent from creating
 * 1.72 children that dominate the entire active-goal pool.
 */
export function deriveSubgoalPriority(parentPriority, margin = SUBGOAL_PRIORITY_MARGIN) {
  const parent = Number.isFinite(parentPriority)
    ? Math.max(0, Math.min(MAX_GOAL_PRIORITY, parentPriority))
    : 0.5;
  const increment = Number.isFinite(margin)
    ? Math.max(0, Math.min(SUBGOAL_PRIORITY_MARGIN, margin))
    : SUBGOAL_PRIORITY_MARGIN;
  return Math.min(MAX_GOAL_PRIORITY, parent + increment);
}
