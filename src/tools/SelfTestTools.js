import { collectRuntimeHealthSnapshot } from "../agent/RuntimeHealthMonitor.js";

export function registerSelfTestTools(forge) {
  const readOnlyHealthSnapshot = async () => {
    if (!forge.agent) return "Agent not linked to ToolForge.";
    return JSON.stringify(collectRuntimeHealthSnapshot(forge.agent), null, 2);
  };

  // Keep the historical names as compatibility aliases. These operations are
  // now passive snapshots; neither executes the retired mutating test suite.
  forge._nat(
    "self_test_run",
    readOnlyHealthSnapshot,
    "Read-only runtime health snapshot: graph size, bounded cognitive metrics, and pressure warnings. Does not run tests or modify memory.",
    [{ name: "mode", type: "string", desc: "Legacy compatibility argument; ignored." }],
    null,
    null,
    "TEST"
  );

  forge._nat(
    "run_self_diagnostics",
    readOnlyHealthSnapshot,
    "Read-only runtime diagnostics snapshot. Does not run tests, write to memory, or alter cognitive state.",
    [],
    null,
    null,
    "TEST"
  );
}
