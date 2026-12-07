import { SelfTest } from "../agent/SelfTest.js";

export function registerSelfTestTools(forge) {
  forge._nat(
    "self_test_run",
    async (args) => {
      if (!forge.agent) return "Agent not linked to ToolForge.";
      const tester = forge.agent.selfTest || new SelfTest(forge.agent);
      const isFull = typeof args === "string" ? args.toLowerCase().includes("full") : false;
      const res = await tester.runDiagnostics(isFull);
      return typeof res === "string" ? res : "Self-test diagnostics completed successfully.";
    },
    "Run internal self-diagnostics to detect infinite loops, freezes, and memory integrity issues.",
    [{ name: "mode", type: "string", desc: "Mode: fast or full" }],
    null,
    null,
    "TEST"
  );

  forge._nat(
    "run_self_diagnostics",
    async (args) => {
      if (!forge.agent) return "Agent not linked to ToolForge.";
      const tester = forge.agent.selfTest || new SelfTest(forge.agent);
      const isFull = typeof args === "string" ? args.toLowerCase().includes("full") : false;
      const res = await tester.runDiagnostics(isFull);
      return typeof res === "string" ? res : "Self-test diagnostics completed successfully.";
    },
    "Run internal self-diagnostics to detect infinite loops, freezes, and memory integrity issues.",
    [],
    null,
    null,
    "TEST"
  );
}

