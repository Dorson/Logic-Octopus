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
      conns: swarm.conns,
      msgCount: swarm.msgCount,
      syncCount: swarm.syncCount,
      learnCount: swarm.learnCount,
    };

    const expectedProcessMonitor = () => {
      const bridge = oct?.workerBridge;
      const worker = !bridge
        ? "Worker: Unavailable"
        : bridge.isWorkerActive ? "Worker: Blob Active" : "Worker: Standby";

      let sparsity = null;
      try {
        sparsity = oct?.graph?.getTopKMaskSparsity?.() || null;
      } catch {
        sparsity = null;
      }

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
      swarm.conns = new Map([
        ["probe-link-a", { open: true }],
        ["probe-link-b", { open: true }],
        ["probe-link-closed", { open: false }],
      ]);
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
        openPeerLinks: document.getElementById("swarm-open-connection-count")?.textContent || null,
        transportMessages: document.getElementById("s-transport-msg-count")?.textContent || null,
        displayedGossipRows: document.getElementById("swarm-msg-count")?.textContent || null,
        syncCount: document.getElementById("s-syncs")?.textContent || null,
        learningEvents: document.getElementById("s-learned")?.textContent || null,
        initialRows,
        displayedRowsAfterGossip,
      };

      // An active WebRTC link can exist before a remote identity sends metadata.
      swarm.peers = new Map();
      swarm.conns = new Map([["lo16-hive-boot-1", { open: true }]]);
      swarmView.render();
      const openLinkBeforePeerMetadata = {
        peerCount: document.getElementById("swarm-peer-count")?.textContent || null,
        openPeerLinks: document.getElementById("swarm-open-connection-count")?.textContent || null,
      };

      // Reset both the peer registry and transport connections to verify zero state.
      swarm.peers = new Map();
      swarm.conns = new Map();
      swarm.msgCount = 0;
      swarm.syncCount = 0;
      swarm.learnCount = 0;
      swarmView.render();
      const zeros = {
        peerCount: document.getElementById("swarm-peer-count")?.textContent || null,
        openPeerLinks: document.getElementById("swarm-open-connection-count")?.textContent || null,
        transportMessages: document.getElementById("s-transport-msg-count")?.textContent || null,
        displayedGossipRows: document.getElementById("swarm-msg-count")?.textContent || null,
        syncCount: document.getElementById("s-syncs")?.textContent || null,
        learningEvents: document.getElementById("s-learned")?.textContent || null,
      };

      // The Terminal view is driven by the canonical runtime; refresh it and
      // compare its exact strings with the worker bridge and graph's own
      // sparsity accessor in the same synchronous tick so live autonomous
      // mutations cannot drift between expected and rendered snapshots.
      clickView("terminal");
      const terminalView = ui.viewManager.views.get("terminal");
      if (typeof terminalView?.updateActiveMonitor === "function") {
        terminalView.updateActiveMonitor();
      }
      const terminalExpected = expectedProcessMonitor();
      const terminalActual = {
        worker: document.getElementById("worker-bridge-stat")?.textContent || null,
        sparsity: document.getElementById("synaptic-sparsity-stat")?.textContent || null,
      };

      return {
        populated,
        openLinkBeforePeerMetadata,
        zeros,
        terminalExpected,
        terminalActual,
        originalSwarmCountersRestorable: true,
      };
    } finally {
      swarm.peers = original.peers;
      swarm.conns = original.conns;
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
    openPeerLinkCountReadsLiveTransportMap:
      result.populated.openPeerLinks === "2",
    activeLinkIsVisibleBeforePeerMetadataArrives:
      result.openLinkBeforePeerMetadata.peerCount === "0" &&
      result.openLinkBeforePeerMetadata.openPeerLinks === "1",
    syncAndLearningCountersReadActualFields:
      result.populated.syncCount === "5" &&
      result.populated.learningEvents === "3",
    gossipRowsRemainSeparateFromTransportCount:
      Number(result.populated.displayedGossipRows) === result.populated.initialRows + 1 &&
      Number(result.populated.displayedGossipRows) === Number(result.populated.displayedRowsAfterGossip) &&
      result.populated.displayedGossipRows !== result.populated.transportMessages,
    allCountersUpdateToZero:
      result.zeros.peerCount === "0" &&
      result.zeros.openPeerLinks === "0" &&
      result.zeros.transportMessages === "0" &&
      result.zeros.syncCount === "0" &&
      result.zeros.learningEvents === "0",
    displayedRowCountIsNotOverwrittenBySwarmRefresh:
      result.zeros.displayedGossipRows === result.populated.displayedGossipRows,
    processMonitorMatchesLiveWorkerAndGraphTelemetry:
      result.terminalActual.worker === result.terminalExpected.worker &&
      result.terminalActual.sparsity === result.terminalExpected.sparsity,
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
