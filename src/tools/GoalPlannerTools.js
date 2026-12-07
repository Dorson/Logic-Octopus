import { HierarchicalGoalPlanner } from "../cognition/HierarchicalGoalPlanner.js";
import { bus } from "../bus.js";

/**
 * Registers autonomous Hierarchical Planning tools with ToolForge.
 * Enables the digital entity to decompose macro-goals, inspect plan status, and adapt subgoals.
 * @param {ToolForge} forge 
 */
export function registerGoalPlannerTools(forge) {
  forge._nat(
    "goal_decompose",
    async (args) => {
      const agent = forge.agent || (typeof window !== "undefined" ? window.agent : null);
      const planner = agent?.hierarchicalPlanner || agent?.goalPlanner;
      if (!planner) {
        return "Hierarchical Goal Planner is not initialized.";
      }
      const macroGoal = args ? args.trim() : "Autonomous epistemic self-evolution";
      const plan = await planner.decomposeGoal(macroGoal);
      return `Successfully decomposed macro-goal into ${plan.subgoals.length} subgoals. Plan ID: ${plan.planId}.`;
    },
    "Decomposes a macro-goal into a structured Hierarchical Task Network (HTN) of sequenced subgoals using Active Inference EFE.",
    [{ name: "macroGoal", type: "string", desc: "The high-level objective to decompose" }],
    null,
    null,
    "PLANNING"
  );

  forge._nat(
    "plan_status",
    async (args) => {
      const agent = forge.agent || (typeof window !== "undefined" ? window.agent : null);
      const planner = agent?.hierarchicalPlanner || agent?.goalPlanner;
      if (!planner) {
        return "Hierarchical Goal Planner is not initialized.";
      }
      return await planner.readPlanStatus();
    },
    "Reads the current long-horizon hierarchical plan, subgoal statuses, and Expected Free Energy (EFE) metrics.",
    [],
    null,
    null,
    "PLANNING"
  );

  forge._nat(
    "plan_adapt",
    async (args) => {
      const agent = forge.agent || (typeof window !== "undefined" ? window.agent : null);
      const planner = agent?.hierarchicalPlanner || agent?.goalPlanner;
      if (!planner) {
        return "Hierarchical Goal Planner is not initialized.";
      }
      const reason = args ? args.trim() : "Autonomous re-planning adjustment";
      const plan = await planner.adaptPlan(reason);
      return `Successfully adapted hierarchical plan due to: "${reason}". Active subgoals re-synchronized.`;
    },
    "Adapts and re-plans active subgoals when encountering execution friction, bottlenecks, or belief updates.",
    [{ name: "reason", type: "string", desc: "The reason for plan adaptation" }],
    null,
    null,
    "PLANNING"
  );
}
