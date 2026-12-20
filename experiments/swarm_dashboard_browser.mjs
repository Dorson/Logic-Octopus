import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const appUrl = process.env.SWARM_DASHBOARD_URL;
const outputPath = process.env.SWARM_DASHBOARD_REPORT ||
  "artifacts/swarm-dashboard-browser.json";

if (!appUrl) throw new Error("SWARM_DASHBOARD_URL is required.");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(String(error?.message || error)));
page.on("console", message => {
  if (message.type() === "error") consoleErrors.push(message.text());
});

try {
  const startedAt = Date.now();
  await page.goto(appUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(
    () => Boolean(
      window.Octopus?._booted === true &&
      window.UI?.viewManager?.views instanceof Map &&
      window.UI.viewManager.views.get("swarm") &&
      window.UI.viewManager.views.get("terminal")
    ),
    null,
    { timeout: 120_000 },
  );

  const result = await page.evaluate(async () => {
    const oct = window.Octopus;
    const ui = window.UI;
    const swarmView = ui.viewManager.views.get("swarm");
    const swarm = oct?.swarm;
    if (!swarm || !swarmView) throw new Error("The live Swarm runtime/view is unavailable.");

    const original = {
      peers: swarm.peers,
      msgCount: swarm.msgCount,
      syncCount: swarm.syncCount,
      learnCount: swarm.learnCount,
    };

    const expectedProcessMonitor = sparsity => {
      const bridge = oct?.workerBridge;
      const worker = !bridge
        ? "Worker: Unavailable"
        : bridge.isWorkerActive ? "Worker: Blob Active" : "Worker: Standby";

      let sparsityText = "Sparsity: Unavailable";
      if (
        sparsity &&
        Number.isFinite(sparsity.totalEdges) &&
        sparsity.totalEdges > 0 &&
        Number.isFinite(sparsity.sparsityPercent) &&
        Number.isFinite(sparsity.activeEdges)
      ) {
        sparsityText = `Sparsity: ${sparsity.sparsityPercent.toFixed(0)}% Pruned (${sparsity.activeEdges}/${sparsity.totalEdges})`;
      } else if (sparsity && Number.isFinite(sparsity.totalEdges) && sparsity.totalEdges === 0) {
        sparsityText = "Sparsity: No graph edges";
      }
      return { worker, sparsity: sparsityText };
    };

    const clickView = name => {
      const nav = document.querySelector(`.sb-item[data-view="view-${name}"]`);
      if (!nav) throw new Error(`Navigation item view-${name} was not found.`);
      nav.click();
    };

    try {
      // Show the actual Swarm view and temporarily set the authoritative counters.
      clickView("swarm");
      swarm.peers = new Map([["probe-peer-a", {}], ["probe-peer-b", {}]]);
      swarm.msgCount = 401;
      swarm.syncCount = 5;
      swarm.learnCount = 3;
      swarmView.render();

      const initialRows = Number.parseInt(
        document.getElementById("swarm-msg-count")?.textContent || "0",
        10,
      );
      ui.gossip("probe-peer", "GOSSIP", "Controlled dashboard row probe", false);
      const displayedRowsAfterGossip = document.getElementById("swarm-msg-count")?.textContent || null;
      swarmView.render();

      const populated = {
        peerCount: document.getElementById("swarm-peer-count")?.textContent || null,
        transportMessages: document.getElementById("s-transport-msg-count")?.textContent || null,
        displayedGossipRows: document.getElementById("swarm-msg-count")?.textContent || null,
        syncCount: document.getElementById("s-syncs")?.textContent || null,
        learningEvents: document.getElementById("s-learned")?.textContent || null,
        initialRows,
        displayedRowsAfterGossip,
      };

      // Explicitly verify that the transport and DOM counters can differ, and
      // that resetting transport telemetry to zero updates the visible values.
      swarm.peers = new Map();
      swarm.msgCount = 0;
      swarm.syncCount = 0;
      swarm.learnCount = 0;
      swarmView.render();
      const zeros = {
        peerCount: document.getElementById("swarm-peer-count")?.textContent || null,
        transportMessages: document.getElementById("s-transport-msg-count")?.textContent || null,
        displayedGossipRows: document.getElementById("swarm-msg-count")?.textContent || null,
        syncCount: document.getElementById("s-syncs")?.textContent || null,
        learningEvents: document.getElementById("s-learned")?.textContent || null,
      };

      // Capture one authoritative graph snapshot, then make the terminal view
      // render synchronously from that exact snapshot. This isolates the UI
      // formatter from live graph growth between two independent reads.
      clickView("terminal");
      await new Promise(resolve => setTimeout(resolve, 400));
      const graph = oct?.graph;
      const terminalView = ui.viewManager.views.get("terminal");
      if (!graph || typeof graph.getTopKMaskSparsity !== "function") {
        throw new Error("The live graph sparsity accessor is unavailable.");
      }
      if (!terminalView || typeof terminalView.updateActiveMonitor !== "function") {
        throw new Error("The Terminal monitor refresh method is unavailable.");
      }

      const originalSparsityDescriptor =
        Object.getOwnPropertyDescriptor(graph, "getTopKMaskSparsity");
      const originalSparsityAccessor = graph.getTopKMaskSparsity;
      const sparsitySnapshot = Object.freeze({
        ...originalSparsityAccessor.call(graph),
      });

      let terminalExpected;
      let terminalActual;
      try {
        graph.getTopKMaskSparsity = () => sparsitySnapshot;
        terminalView.updateActiveMonitor();
        terminalExpected = expectedProcessMonitor(sparsitySnapshot);
        terminalActual = {
          worker: document.getElementById("worker-bridge-stat")?.textContent || null,
          sparsity: document.getElementById("synaptic-sparsity-stat")?.textContent || null,
        };
      } finally {
        if (originalSparsityDescriptor) {
          Object.defineProperty(graph, "getTopKMaskSparsity", originalSparsityDescriptor);
        } else {
          delete graph.getTopKMaskSparsity;
        }
      }

      const sparsityPercentMatchesCapturedCounts =
        Number.isFinite(sparsitySnapshot.totalEdges) &&
        Number.isFinite(sparsitySnapshot.activeEdges) &&
        Number.isFinite(sparsitySnapshot.sparsityPercent) &&
        (sparsitySnapshot.totalEdges === 0
          ? terminalActual.sparsity === "Sparsity: No graph edges"
          : Number(sparsitySnapshot.sparsityPercent.toFixed(0)) ===
            Number((100 * (1 - sparsitySnapshot.activeEdges / sparsitySnapshot.totalEdges)).toFixed(0)));

      return {
        populated,
        zeros,
        terminalExpected,
        terminalActual,
        sparsitySnapshot,
        sparsityPercentMatchesCapturedCounts,
        originalSwarmCountersRestorable: true,
      };
    } finally {
      swarm.peers = original.peers;
      swarm.msgCount = original.msgCount;
      swarm.syncCount = original.syncCount;
      swarm.learnCount = original.learnCount;
    }
  });

  const assertions = {
    receivedTransportMessagesReadFromMsgCount:
      result.populated.transportMessages === "401",
    peerCountReadsLiveMapSize:
      result.populated.peerCount === "2",
    syncAndLearningCountersReadActualFields:
      result.populated.syncCount === "5" &&
      result.populated.learningEvents === "3",
    gossipRowsRemainSeparateFromTransportCount:
      Number(result.populated.displayedGossipRows) === result.populated.initialRows + 1 &&
      Number(result.populated.displayedGossipRows) === Number(result.populated.displayedRowsAfterGossip) &&
      result.populated.displayedGossipRows !== result.populated.transportMessages,
    allCountersUpdateToZero:
      result.zeros.peerCount === "0" &&
      result.zeros.transportMessages === "0" &&
      result.zeros.syncCount === "0" &&
      result.zeros.learningEvents === "0",
    displayedRowCountIsNotOverwrittenBySwarmRefresh:
      result.zeros.displayedGossipRows === result.populated.displayedGossipRows,
    processMonitorMatchesOneConsistentWorkerAndGraphSnapshot:
      result.terminalActual.worker === result.terminalExpected.worker &&
      result.terminalActual.sparsity === result.terminalExpected.sparsity &&
      result.sparsityPercentMatchesCapturedCounts,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    appUrl,
    bootTimeMs: Date.now() - startedAt,
    pageErrors,
    consoleErrors,
    assertions,
    passed: Object.values(assertions).every(Boolean),
    result,
  };

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    passed: report.passed,
    assertions,
    result,
    pageErrors,
    consoleErrors,
    outputPath,
  }, null, 2));

  assert.equal(report.passed, true, "Swarm/Process Monitor browser acceptance checks failed.");
  assert.equal(pageErrors.length, 0, "Swarm/Process Monitor browser run recorded page errors.");
} finally {
  await browser.close();
}
