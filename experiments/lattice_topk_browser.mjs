import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const baselineUrl = process.env.LATTICE_BASELINE_URL;
const candidateUrl = process.env.LATTICE_CANDIDATE_URL;
const baselineSha = process.env.BASELINE_SHA || "unknown";
const candidateSha = process.env.CANDIDATE_SHA || "unknown";
const outputPath = process.env.LATTICE_BROWSER_REPORT ||
  "artifacts/lattice-topk-browser.json";

if (!baselineUrl || !candidateUrl) {
  throw new Error("LATTICE_BASELINE_URL and LATTICE_CANDIDATE_URL are required.");
}

async function runBuild(label, url) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", error => pageErrors.push(String(error?.message || error)));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  const startedAt = Date.now();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(
      () => Boolean(
        window.Octopus?._booted === true &&
        window.UI?.viewManager?.views instanceof Map &&
        window.UI.viewManager.views.get("lattice") &&
        document.getElementById("lattice-body")
      ),
      null,
      { timeout: 120_000 },
    );

    const marker = "lattice-topk-controlled-probe";
    await page.evaluate(() => {
      const nav = document.querySelector('.sb-item[data-view="view-lattice"]');
      if (!nav) throw new Error("Lattice navigation item is unavailable.");
      nav.click();
    });
    await page.waitForTimeout(100);
    await page.waitForFunction(() => {
      const batcher = globalThis[Symbol.for("logic_octopus.bitintel_singleton")]?.batcher;
      return !batcher || (batcher.queueDepth === 0 && batcher.isProcessing === false);
    }, null, { timeout: 15_000 });

    const refreshCountBefore = await page.evaluate(value => {
      const latticeView = window.UI.viewManager.views.get("lattice");
      const nodes = new Map();
      for (let index = 0; index < 150; index++) {
        const node = {
          id: `early-${index}`,
          lbl: `early-${index}`,
          act: 0.2 + index / 2000,
          blf: 0.4,
          isCore: false,
          oIds: [],
          oNames: [],
          __latticeProbe: value,
        };
        nodes.set(node.id, node);
      }
      for (let index = 150; index < 500; index++) {
        const node = {
          id: `late-${index}`,
          lbl: `late-${index}`,
          act: 0.5 + (index - 150) / 1000,
          blf: 0.4,
          isCore: false,
          oIds: [],
          oNames: [],
          __latticeProbe: value,
        };
        nodes.set(node.id, node);
      }

      // Deliver repeated same-turn graph notifications. The candidate uses the
      // batcher's keyed queue to coalesce these before the refresh executes.
      const before = latticeView.refreshCount || 0;
      for (let index = 0; index < 20; index++) {
        latticeView.onUpdate("lattice", nodes);
      }
      return before;
    }, marker);

    await page.waitForFunction(
      value => {
        const view = window.UI?.viewManager?.views?.get("lattice");
        return Array.isArray(view?.visibleNodes) &&
          view.visibleNodes.length === 150 &&
          view.visibleNodes.some(node => node.__latticeProbe === value);
      },
      marker,
      { timeout: 20_000 },
    );

    const probe = await page.evaluate(({ markerValue, refreshBefore }) => {
      const latticeView = window.UI.viewManager.views.get("lattice");
      const visible = latticeView.visibleNodes;
      const statusText = document.getElementById("lattice-sample-status")?.textContent?.trim() || null;
      const rows = Array.from(document.querySelectorAll("#lattice-body tr"))
        .map(row => row.textContent?.trim() || "")
        .filter(Boolean);

      return {
        navigationActive: document.getElementById("view-lattice")?.classList.contains("active") === true,
        visibleCount: visible.length,
        firstVisibleLabel: visible[0]?.lbl || null,
        lastVisibleLabel: visible[visible.length - 1]?.lbl || null,
        lateCandidateCount: visible.filter(node => String(node.lbl).startsWith("late-")).length,
        allVisibleAreLateCandidates: visible.every(node => String(node.lbl).startsWith("late-")),
        visibleLabels: visible.map(node => node.lbl),
        statusText,
        selectionStats: latticeView.selectionStats || null,
        refreshCount: latticeView.refreshCount ?? null,
        refreshCountDelta: (latticeView.refreshCount || 0) - refreshBefore,
        renderedRows: rows.length,
        firstRenderedRow: rows[0] || null,
      };
    }, { markerValue: marker, refreshBefore: refreshCountBefore });

    return {
      label,
      url,
      bootTimeMs: Date.now() - startedAt,
      pageErrors,
      consoleErrors,
      probe,
    };
  } finally {
    await browser.close();
  }
}

const baseline = await runBuild("baseline", baselineUrl);
const candidate = await runBuild("candidate", candidateUrl);

const stats = candidate.probe.selectionStats;

// Independent oracle over the 500 controlled nodes. Both builds must return
// the same mathematically correct global top-K; current main is not expected
// to reproduce a defect that has already been fixed.
const expectedTop150Labels = Array.from({ length: 500 }, (_, index) => ({
  lbl: index < 150 ? `early-${index}` : `late-${index}`,
  act: index < 150 ? 0.2 + index / 2000 : 0.5 + (index - 150) / 1000,
}))
  .sort((left, right) => right.act - left.act)
  .slice(0, 150)
  .map(node => node.lbl);

const matchesIndependentOracle = probe =>
  probe.visibleCount === expectedTop150Labels.length &&
  JSON.stringify(probe.visibleLabels) === JSON.stringify(expectedTop150Labels);

const assertions = {
  bothViewsActivatedAndRenderedTheControlledSample:
    baseline.probe.navigationActive &&
    candidate.probe.navigationActive &&
    baseline.probe.visibleCount === 150 &&
    candidate.probe.visibleCount === 150,
  baselineMatchesIndependentGlobalTop150Oracle:
    matchesIndependentOracle(baseline.probe),
  candidateMatchesIndependentGlobalTop150Oracle:
    matchesIndependentOracle(candidate.probe),
  candidateSelectionScansAllEligibleNodes:
    stats?.scannedNodes === 500 &&
    stats?.eligibleNodes === 500 &&
    stats?.selectedNodes === 150,
  candidateRetainsNoMoreThan150Candidates:
    stats?.retainedCandidates === 150 &&
    stats?.peakHeapSize <= 150,
  twentySameTurnNotificationsCoalesceIntoOneCandidateRefresh:
    candidate.probe.refreshCountDelta === 1,
  candidateExposesItsSamplingRuleAndCost:
    typeof candidate.probe.statusText === "string" &&
    candidate.probe.statusText.includes("Top 150/500 eligible") &&
    candidate.probe.statusText.includes("scanned 500") &&
    Number.isFinite(stats?.durationMs),
  bothBuildsHaveNoBrowserPageErrors:
    baseline.pageErrors.length === 0 &&
    candidate.pageErrors.length === 0,
};

const report = {
  generatedAt: new Date().toISOString(),
  baselineSha,
  candidateSha,
  mode: "pinned-production-builds-real-lattice-view",
  assertions,
  passed: Object.values(assertions).every(Boolean),
  baseline,
  candidate,
};

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  passed: report.passed,
  assertions,
  baseline: baseline.probe,
  candidate: candidate.probe,
  pageErrors: { baseline: baseline.pageErrors, candidate: candidate.pageErrors },
  consoleErrors: { baseline: baseline.consoleErrors, candidate: candidate.consoleErrors },
  outputPath,
}, null, 2));

assert.equal(report.passed, true, "Lattice top-K browser assertions failed.");
