/**
 * Determines whether a goal can run without violating suspended ancestry.
 *
 * Conflict arbitration can suspend a parent while leaving its descendants
 * active in the goal list. Those descendants must not keep executing.
 * Missing ancestors and parent cycles fail closed rather than authorizing work.
 *
 * @param {object|null} goal
 * @param {Array<object>} goals
 * @param {string|null} fallbackParentId
 * @returns {boolean}
 */
export function isGoalHierarchyRunnable(goal, goals, fallbackParentId = null) {
  if (!goal || goal.suspended || !Array.isArray(goals)) return false;

  // A goal with a still-active predecessor is not ready, even in the scheduler fallback.
  if (goal.dependsOn && goals.some(candidate => candidate && candidate.id === goal.dependsOn)) {
    return false;
  }

  const visited = new Set();
  if (goal.id) visited.add(goal.id);

  let parentId = goal.parentId || fallbackParentId || null;
  let remaining = goals.length;

  while (parentId) {
    if (visited.has(parentId) || remaining-- <= 0) return false;
    visited.add(parentId);

    const parent = goals.find(candidate => candidate && candidate.id === parentId);
    if (!parent || parent.suspended) return false;

    // A descendant cannot bypass an unresolved prerequisite owned by an ancestor.
    if (parent.dependsOn && goals.some(candidate => candidate && candidate.id === parent.dependsOn)) {
      return false;
    }

    parentId = parent.parentId || null;
  }

  return true;
}
