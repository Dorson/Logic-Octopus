/**
 * UserTaskLedger
 *
 * Session-scoped, trusted association between user-ingress tickets and exact
 * live GoalManager goal objects. The ledger is bound to the exact GoalManager
 * instance registered by AgentCore; caller-created arrays cannot impersonate
 * its active-goal snapshot.
 *
 * Ownership is attribution only. It grants no consent, admissibility, safety
 * approval, priority, or authority to interrupt another task.
 */
const EMPTY_TASK_PROVENANCE = Object.freeze({
  taskId: null,
  taskIds: Object.freeze([]),
});

function validGoal(value) {
  return value && typeof value === "object" &&
    typeof value.id === "string" && value.id.trim()
    ? value
    : null;
}

function readBoundedInteger(value, fallback, minimum, maximum) {
  return Number.isInteger(value) && value >= minimum && value <= maximum
    ? value
    : fallback;
}

export class UserTaskLedger {
  #ingressAuthority;
  #goalManager = null;
  #ticketRecords = new WeakMap();
  #tasks = new Map();
  #goalToTasks = new Map();
  #goalObjectsById = new Map();
  #sequence = 0n;
  #maxActiveTasks;
  #maxTasksPerGoal;

  constructor(ingressAuthority, options = {}) {
    if (!ingressAuthority ||
        (typeof ingressAuthority !== "object" && typeof ingressAuthority !== "function")) {
      throw new TypeError("UserTaskLedger requires an ingress authority capability");
    }
    this.#ingressAuthority = ingressAuthority;
    this.#maxActiveTasks = readBoundedInteger(options.maxActiveTasks, 256, 1, 4096);
    this.#maxTasksPerGoal = readBoundedInteger(options.maxTasksPerGoal, 32, 1, 256);
  }

  /**
   * AgentCore registers the single authoritative GoalManager after its
   * construction. The private ingress capability prevents arbitrary modules
   * from registering a substitute manager.
   */
  registerGoalManager(authority, goalManager) {
    if (authority !== this.#ingressAuthority ||
        !goalManager || !Array.isArray(goalManager.goals)) {
      return false;
    }
    if (this.#goalManager && this.#goalManager !== goalManager) return false;
    this.#goalManager = goalManager;
    return true;
  }

  issueTicket(authority, activeGoals = undefined) {
    if (authority !== this.#ingressAuthority ||
        !this.#isManagerSnapshot(activeGoals)) {
      return null;
    }
    this.sweep(activeGoals);
    if (this.#tasks.size >= this.#maxActiveTasks) return null;

    this.#sequence += 1n;
    const taskId = "user-task:" + this.#sequence.toString(36);
    const ticket = Object.freeze(Object.create(null));
    const record = {
      id: taskId,
      sequence: this.#sequence,
      turnFinished: false,
      goalIds: new Set(),
      createdAt: Date.now(),
    };

    this.#ticketRecords.set(ticket, record);
    this.#tasks.set(taskId, record);
    return ticket;
  }

  attachGoal(ticket, goal, goalManager) {
    const record = ticket && typeof ticket === "object"
      ? this.#ticketRecords.get(ticket)
      : null;
    const trustedGoal = validGoal(goal);

    if (!record || record.turnFinished ||
        this.#tasks.get(record.id) !== record ||
        !trustedGoal ||
        goalManager !== this.#goalManager ||
        !this.#goalManager?.goals?.includes(trustedGoal)) {
      return false;
    }

    return this.#link(record, trustedGoal);
  }

  inheritGoalBindings(parentGoal, childGoal, activeGoals, goalManager) {
    const parent = validGoal(parentGoal);
    const child = validGoal(childGoal);
    if (!parent || !child || parent === child ||
        goalManager !== this.#goalManager ||
        !this.#isManagerSnapshot(activeGoals) ||
        !activeGoals.includes(parent) || !activeGoals.includes(child) ||
        child.parentId !== parent.id) {
      return false;
    }

    this.sweep(activeGoals);
    const parentTasks = this.#goalToTasks.get(parent.id);
    if (!parentTasks || parentTasks.size === 0) return false;

    let inherited = false;
    for (const taskId of parentTasks) {
      const record = this.#tasks.get(taskId);
      if (record && this.#link(record, child)) inherited = true;
    }
    return inherited;
  }

  finishTurn(ticket, activeGoals = undefined) {
    const record = ticket && typeof ticket === "object"
      ? this.#ticketRecords.get(ticket)
      : null;
    if (!record || this.#tasks.get(record.id) !== record) return false;

    record.turnFinished = true;
    if (this.#isManagerSnapshot(activeGoals)) this.sweep(activeGoals);
    this.#closeIfOrphaned(record);
    return true;
  }

  /**
   * Returns true only for an unforgeable ticket issued by this ledger while its
   * originating AgentCore user turn is still active.
   */
  isActiveTicket(ticket) {
    const record = ticket && typeof ticket === "object"
      ? this.#ticketRecords.get(ticket)
      : null;
    return Boolean(record && !record.turnFinished && this.#tasks.get(record.id) === record);
  }

  sweep(activeGoals) {
    if (!this.#isManagerSnapshot(activeGoals)) return 0;

    const activeById = new Map();
    for (const goal of activeGoals) {
      const trustedGoal = validGoal(goal);
      if (trustedGoal) activeById.set(trustedGoal.id, trustedGoal);
    }

    let removedLinks = 0;
    for (const [goalId, knownGoal] of this.#goalObjectsById) {
      if (activeById.get(goalId) === knownGoal) continue;
      const taskIds = this.#goalToTasks.get(goalId);
      this.#goalObjectsById.delete(goalId);
      this.#goalToTasks.delete(goalId);
      if (!taskIds) continue;
      for (const taskId of taskIds) {
        const record = this.#tasks.get(taskId);
        if (!record) continue;
        record.goalIds.delete(goalId);
        removedLinks += 1;
      }
    }

    for (const record of this.#tasks.values()) {
      this.#closeIfOrphaned(record);
    }
    return removedLinks;
  }

  getTaskProvenanceForGoal(goal, activeGoals = undefined) {
    const trustedGoal = validGoal(goal);
    if (!trustedGoal || !this.#isManagerSnapshot(activeGoals) ||
        !activeGoals.includes(trustedGoal)) {
      return EMPTY_TASK_PROVENANCE;
    }
    this.sweep(activeGoals);
    if (this.#goalObjectsById.get(trustedGoal.id) !== trustedGoal) {
      return EMPTY_TASK_PROVENANCE;
    }

    const taskIds = [...(this.#goalToTasks.get(trustedGoal.id) || [])]
      .filter(taskId => this.#tasks.has(taskId))
      .sort((left, right) => {
        const a = this.#tasks.get(left)?.sequence || 0n;
        const b = this.#tasks.get(right)?.sequence || 0n;
        return a < b ? -1 : a > b ? 1 : 0;
      });

    if (taskIds.length === 0) return EMPTY_TASK_PROVENANCE;
    const frozenTaskIds = Object.freeze(taskIds);
    return Object.freeze({
      taskId: frozenTaskIds.length === 1 ? frozenTaskIds[0] : null,
      taskIds: frozenTaskIds,
    });
  }

  get activeTaskCount() {
    return this.#tasks.size;
  }

  #isManagerSnapshot(activeGoals) {
    return Array.isArray(activeGoals) &&
      this.#goalManager !== null &&
      activeGoals === this.#goalManager.goals;
  }

  #link(record, goal) {
    if (!record || this.#tasks.get(record.id) !== record ||
        !this.#goalManager?.goals?.includes(goal)) {
      return false;
    }
    const goalId = goal.id;
    const knownGoal = this.#goalObjectsById.get(goalId);
    if (knownGoal && knownGoal !== goal) return false;

    const existing = this.#goalToTasks.get(goalId);
    if (record.goalIds.has(goalId)) return true;
    if (existing && existing.size >= this.#maxTasksPerGoal) return false;

    this.#goalObjectsById.set(goalId, goal);
    let taskIds = existing;
    if (!taskIds) {
      taskIds = new Set();
      this.#goalToTasks.set(goalId, taskIds);
    }
    taskIds.add(record.id);
    record.goalIds.add(goalId);
    return true;
  }

  #closeIfOrphaned(record) {
    if (!record || !record.turnFinished || record.goalIds.size > 0) return false;
    if (this.#tasks.get(record.id) !== record) return false;
    this.#tasks.delete(record.id);
    record.goalIds.clear();
    return true;
  }
}
