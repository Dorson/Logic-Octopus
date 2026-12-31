import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { SwarmView } from "../src/ui/SwarmView.js";
import { TerminalView } from "../src/ui/TerminalView.js";
import { Profiler } from "../src/core/utils.js";
import { StallTracer } from "../src/core/StallTracer.js";

function replaceGlobal(name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {
    configurable: true,
    enumerable: descriptor?.enumerable ?? false,
    writable: true,
    value,
  });
  return () => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  };
}

function withDashboardDom(elements, run) {
  const restore = replaceGlobal("document", {
    getElementById(id) {
      return elements[id] || null;
    },
  });
  try { return run(); }
  finally { restore(); }
}

function activeView() {
  return { classList: { contains: value => value === "active" } };
}

test("SwarmView reads the authoritative Octopus transport fields and leaves gossip-row count separate", () => {
  const elements = {
    "view-swarm": activeView(),
    "s-consensus": { textContent: "0" },
    "swarm-peer-count": { textContent: "0" },
    "swarm-open-connection-count": { textContent: "0" },
    "s-transport-msg-count": { textContent: "0" },
    "swarm-msg-count": { textContent: "17" },
    "s-syncs": { textContent: "0" },
    "s-learned": { textContent: "0" },
  };
  const restoreWindow = replaceGlobal("window", {
    Octopus: {
      swarm: {
        peers: new Map([["peer-a", {}], ["peer-b", {}]]),
        conns: new Map([["slot-a", { open: true }], ["slot-b", { open: true }], ["slot-c", { open: false }]]),
        msgCount: 41,
        syncCount: 5,
        learnCount: 3,
      },
    },
    // The obsolete alias deliberately contains different values; it must be ignored.
    agent: {
      swarm: {
        peers: new Map(),
        messageCount: 999,
        learnedCount: 999,
        syncCount: 999,
      },
    },
  });

  try {
    withDashboardDom(elements, () => SwarmView.render());
    assert.equal(elements["swarm-peer-count"].textContent, "2");
    assert.equal(elements["swarm-open-connection-count"].textContent, "2");
    assert.equal(elements["s-transport-msg-count"].textContent, "41");
    assert.equal(elements["s-syncs"].textContent, "5");
    assert.equal(elements["s-learned"].textContent, "3");
    assert.equal(
      elements["swarm-msg-count"].textContent,
      "17",
      "SwarmView must not overwrite the DOM-owned displayed gossip-row count",
    );
  } finally {
    restoreWindow();
  }
});

test("SwarmView writes real zero counters instead of preserving stale values", () => {
  const elements = {
    "view-swarm": activeView(),
    "s-consensus": { textContent: "8" },
    "swarm-peer-count": { textContent: "4" },
    "swarm-open-connection-count": { textContent: "3" },
    "s-transport-msg-count": { textContent: "41" },
    "swarm-msg-count": { textContent: "9" },
    "s-syncs": { textContent: "5" },
    "s-learned": { textContent: "3" },
  };
  const restoreWindow = replaceGlobal("window", {
    Octopus: {
      swarm: {
        peers: new Map(),
        conns: new Map(),
        msgCount: 0,
        syncCount: 0,
        learnCount: 0,
      },
    },
  });

  try {
    withDashboardDom(elements, () => SwarmView.render());
    assert.equal(elements["swarm-peer-count"].textContent, "0");
    assert.equal(elements["swarm-open-connection-count"].textContent, "0");
    assert.equal(elements["s-transport-msg-count"].textContent, "0");
    assert.equal(elements["s-syncs"].textContent, "0");
    assert.equal(elements["s-learned"].textContent, "0");
    assert.equal(elements["swarm-msg-count"].textContent, "9");
  } finally {
    restoreWindow();
  }
});

test("SwarmView shows an open transport link before peer metadata is known", () => {
  const elements = {
    "view-swarm": activeView(),
    "s-consensus": { textContent: "0" },
    "swarm-peer-count": { textContent: "0" },
    "swarm-open-connection-count": { textContent: "0" },
    "s-transport-msg-count": { textContent: "0" },
    "s-syncs": { textContent: "0" },
    "s-learned": { textContent: "0" },
  };
  const restoreWindow = replaceGlobal("window", {
    Octopus: {
      swarm: {
        peers: new Map(),
        conns: new Map([["lo16-hive-boot-1", { open: true }]]),
        msgCount: 3,
        syncCount: 0,
        learnCount: 0,
      },
    },
  });

  try {
    withDashboardDom(elements, () => SwarmView.render());
    assert.equal(elements["swarm-peer-count"].textContent, "0",
      "the peer identity map can be empty before a remote metadata packet arrives");
    assert.equal(elements["swarm-open-connection-count"].textContent, "1",
      "an open PeerJS data channel must be visible as an active transport link");
  } finally {
    restoreWindow();
  }
});

test("SwarmView reports unavailable transport telemetry when the canonical runtime is absent", () => {
  const elements = {
    "view-swarm": activeView(),
    "s-consensus": { textContent: "0" },
    "swarm-peer-count": { textContent: "7" },
    "swarm-open-connection-count": { textContent: "2" },
    "s-transport-msg-count": { textContent: "41" },
    "swarm-msg-count": { textContent: "11" },
    "s-syncs": { textContent: "5" },
    "s-learned": { textContent: "3" },
  };
  const restoreWindow = replaceGlobal("window", { Octopus: null });

  try {
    withDashboardDom(elements, () => SwarmView.render());
    assert.equal(elements["swarm-peer-count"].textContent, "Unavailable");
    assert.equal(elements["swarm-open-connection-count"].textContent, "Unavailable");
    assert.equal(elements["s-transport-msg-count"].textContent, "Unavailable");
    assert.equal(elements["s-syncs"].textContent, "Unavailable");
    assert.equal(elements["s-learned"].textContent, "Unavailable");
    assert.equal(elements["swarm-msg-count"].textContent, "11");
  } finally {
    restoreWindow();
  }
});

test("Process Monitor reads worker and graph telemetry from window.Octopus", () => {
  const elements = {
    "view-profiler": { classList: { contains: () => false } },
    "view-terminal": activeView(),
    "worker-bridge-stat": { textContent: "" },
    "synaptic-sparsity-stat": { textContent: "" },
  };
  const previousUpdateTick = Profiler.updateTick;
  const previousActiveProcesses = Profiler.getActiveProcesses;
  Profiler.updateTick = () => {};
  Profiler.getActiveProcesses = () => [];

  const restoreWindow = replaceGlobal("window", {
    Octopus: {
      workerBridge: { isWorkerActive: true },
      graph: {
        getTopKMaskSparsity: () => ({
          totalEdges: 100,
          activeEdges: 31,
          sparsityPercent: 69,
        }),
      },
    },
    agent: {
      workerBridge: { isWorkerActive: false },
      graph: { getTopKMaskSparsity: () => ({ totalEdges: 100, activeEdges: 0, sparsityPercent: 100 }) },
    },
  });

  try {
    withDashboardDom(elements, () => TerminalView.updateActiveMonitor());
    assert.equal(elements["worker-bridge-stat"].textContent, "Worker: Blob Active");
    assert.equal(elements["synaptic-sparsity-stat"].textContent, "Sparsity: 69% Pruned (31/100)");
  } finally {
    restoreWindow();
    Profiler.updateTick = previousUpdateTick;
    Profiler.getActiveProcesses = previousActiveProcesses;
  }
});

test("Process Monitor displays standby, zero-edge and unavailable states honestly", () => {
  const elements = {
    "view-profiler": { classList: { contains: () => false } },
    "view-terminal": activeView(),
    "worker-bridge-stat": { textContent: "" },
    "synaptic-sparsity-stat": { textContent: "" },
  };
  const previousUpdateTick = Profiler.updateTick;
  const previousActiveProcesses = Profiler.getActiveProcesses;
  Profiler.updateTick = () => {};
  Profiler.getActiveProcesses = () => [];

  const restoreWindow = replaceGlobal("window", {
    Octopus: {
      workerBridge: { isWorkerActive: false },
      graph: { getTopKMaskSparsity: () => ({ totalEdges: 0, activeEdges: 0, sparsityPercent: 0 }) },
    },
  });

  try {
    withDashboardDom(elements, () => TerminalView.updateActiveMonitor());
    assert.equal(elements["worker-bridge-stat"].textContent, "Worker: Standby");
    assert.equal(elements["synaptic-sparsity-stat"].textContent, "Sparsity: No graph edges");

    globalThis.window.Octopus = null;
    withDashboardDom(elements, () => TerminalView.updateActiveMonitor());
    assert.equal(elements["worker-bridge-stat"].textContent, "Worker: Unavailable");
    assert.equal(elements["synaptic-sparsity-stat"].textContent, "Sparsity: Unavailable");
  } finally {
    restoreWindow();
    Profiler.updateTick = previousUpdateTick;
    Profiler.getActiveProcesses = previousActiveProcesses;
  }
});

test("StallTracer captures active goal and graph size from the canonical Octopus runtime", () => {
  const previousSnapshots = StallTracer.snapshots;
  const previousSnapshotContents = previousSnapshots.slice();
  const restoreWindow = replaceGlobal("window", {
    Octopus: {
      metaprocess: {
        goalManager: {
          getCurrentGoal: () => ({ desc: "Inspect runtime evidence pipeline" }),
        },
      },
      graph: { nodes: new Map([["a", {}], ["b", {}], ["c", {}]]) },
    },
    VM: { stress: 0.24 },
    // Obsolete alias deliberately contradicts the actual Octopus runtime.
    agent: {
      goalManager: { getCurrentGoal: () => ({ desc: "Wrong legacy agent goal" }) },
      graph: { nodes: new Map() },
    },
  });

  try {
    const snapshot = StallTracer.captureSnapshot("dashboard-runtime-probe", 12);
    assert.equal(snapshot.systemState.activeGoal, "Inspect runtime evidence pipeline");
    assert.equal(snapshot.systemState.activeNodes, 3);
    assert.equal(snapshot.systemState.vmStress, "24%");
  } finally {
    StallTracer.snapshots = previousSnapshotContents;
    restoreWindow();
  }
});


test("Swarm and Process Monitor views contain no stale window.agent reads", async () => {
  const swarmView = await fs.readFile(new URL("../src/ui/SwarmView.js", import.meta.url), "utf8");
  const terminalView = await fs.readFile(new URL("../src/ui/TerminalView.js", import.meta.url), "utf8");
  const stallTracer = await fs.readFile(new URL("../src/core/StallTracer.js", import.meta.url), "utf8");
  assert.equal(swarmView.includes("window.agent"), false);
  assert.equal(terminalView.includes("window.agent"), false);
  assert.equal(stallTracer.includes("window.agent"), false);
});
