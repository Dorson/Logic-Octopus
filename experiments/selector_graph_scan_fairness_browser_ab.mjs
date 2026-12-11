import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const candidateRoot = process.cwd();
const baselineRoot = path.resolve(process.env.BASELINE_ROOT || "../Logic-Octopus-baseline");
const baselineSha = process.env.BASELINE_SHA || "c04cb76f3cb91ed0690a2a191fd68c35ab0f0de3";
const reportPath = process.env.GRAPH_SCAN_AB_REPORT ||
  "artifacts/selector/graph-scan-fairness-browser-ab.json";
const samples = Math.max(7, Number(process.env.GRAPH_SCAN_AB_SAMPLES || 7));
const graphSize = 120;
const hiddenTargetIndex = 119;
const scanBudget = 40;
const callsToCheck = 6;
const harnessRelative = "experiments/__graph_scan_fairness_harness.html";
const harnessHtml = "<!doctype html><html><head><meta charset='utf-8'><title>Graph scan fairness A/B</title></head><body>Ready</body></html>";

async function prepareRoot(root, expected) {
  const sourcePath = path.join(root, "src/cognition/AutonomousThoughtSelector.js");
  const source = await fs.readFile(sourcePath, "utf8");

  if (expected === "baseline") {
    if (!source.includes("if (++scanned > 40) break;")) {
      throw new Error("Pinned baseline does not contain the expected fixed-prefix 40-node scan.");
    }
  } else {
    if (
      !source.includes("this._graphScanIterator.next()") ||
      !source.includes("const scanBudget = Math.min(40, source.size)") ||
      !source.includes("this._graphScanSource !== source") ||
      !source.includes("this._graphScanIterator = null")
    ) {
      throw new Error("Candidate source does not contain the bounded persistent Map/Set scan cursor.");
    }
  }

  const file = path.join(root, harnessRelative);
  await fs.writeFile(file, harnessHtml);
  return file;
}

function startVite(root, port) {
  const viteCli = path.join(root, "node_modules/vite/bin/vite.js");
  const child = spawn(process.execPath, [
    viteCli, "--host", "127.0.0.1", "--port", String(port), "--strictPort"
  ], {
    cwd: root,
    stdio: "ignore",
    env: { ...process.env, NODE_ENV: "development" }
  });
  return { child, origin: "http://127.0.0.1:" + port };
}

async function waitForServer(server) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.child.exitCode !== null) {
      throw new Error("Vite exited with code " + server.child.exitCode + " at " + server.origin);
    }
    try {
      const response = await fetch(server.origin + "/" + harnessRelative);
      if (response.ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error("Vite server did not become ready at " + server.origin);
}

function makeGraph(useActiveSet) {
  const nodes = new Map();
  const activeNodeSet = useActiveSet ? new Set() : null;

  for (let index = 0; index < graphSize; index++) {
    const id = "node-" + String(index).padStart(3, "0");
    const isTarget = index === hiddenTargetIndex;
    nodes.set(id, {
      id,
      lbl: isTarget ? "late-gap-node-high-uncertainty" : "early-stable-node-" + index,
      blf: isTarget ? 0.1 : 0.95,
      curiosity: isTarget ? 0.95 : 0.05,
      sdr: { b: new Uint32Array(8) },
      act: 0.1,
      oIds: []
    });
    if (activeNodeSet) activeNodeSet.add(id);
  }

  return { nodes, activeNodeSet };
}

async function probeBuild(browser, build, server, sample, useActiveSet) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await page.goto(server.origin + "/" + harnessRelative, {
      waitUntil: "domcontentloaded",
      timeout: 60000
    });

    const result = await page.evaluate(async ({ build, sample, useActiveSet, graphSize, hiddenTargetIndex, callsToCheck }) => {
      const { AutonomousThoughtSelector } = await import("/src/cognition/AutonomousThoughtSelector.js");

      const nodes = new Map();
      const activeNodeSet = useActiveSet ? new Set() : null;
      const targetId = "node-" + String(hiddenTargetIndex).padStart(3, "0");

      for (let index = 0; index < graphSize; index++) {
        const id = "node-" + String(index).padStart(3, "0");
        const isTarget = index === hiddenTargetIndex;
        nodes.set(id, {
          id,
          lbl: isTarget ? "late-gap-node-high-uncertainty" : "early-stable-node-" + index,
          blf: isTarget ? 0.1 : 0.95,
          curiosity: isTarget ? 0.95 : 0.05,
          sdr: { b: new Uint32Array(8) },
          act: 0.1,
          oIds: []
        });
        if (activeNodeSet) activeNodeSet.add(id);
      }

      const agent = {
        graph: { nodes, activeNodeSet },
        thoughtChain: null,
        focusedThoughtChain: null,
        metaprocess: null,
        persistentHomology: null,
        logicEngine: null,
        reasoning: null,
        dialogue: null,
        swarm: null,
        curriculumEngine: null
      };
      const selector = new AutonomousThoughtSelector(agent);
      // The test isolates graph candidate sourcing, not the independent temporal generator.
      selector.temporalEngine = { detectEpistemicBoundaryGaps: () => [] };

      try {
        const rows = [];
        for (let call = 0; call < callsToCheck; call++) {
          const candidates = selector.gatherCandidateInquiries();
          const targetCandidate = candidates.find(candidate =>
            candidate.node?.id === targetId ||
            candidate.concept === "late-gap-node-high-uncertainty"
          );
          rows.push({
            call: call + 1,
            candidates: candidates.length,
            targetFound: Boolean(targetCandidate),
            targetId: targetCandidate?.node?.id || null
          });
        }

        // Record scan cursor identity and iterator state without relying on private iteration internals.
        return {
          build,
          sample,
          sourceKind: useActiveSet ? "active-set" : "map-fallback",
          graphSize,
          scanBudget: 40,
          targetIndex: hiddenTargetIndex,
          calls: rows,
          firstTargetCall: rows.find(row => row.targetFound)?.call ?? null,
          targetFoundCount: rows.filter(row => row.targetFound).length,
          sourceObjectRetained: selector._graphScanSource === (useActiveSet ? activeNodeSet : nodes),
          iteratorRetained: Boolean(selector._graphScanIterator),
          cursorSourceSize: selector._graphScanSource?.size ?? null
        };
      } finally {
        selector.destroy();
      }
    }, { build, sample, useActiveSet, graphSize, hiddenTargetIndex, callsToCheck });

    return { ...result, pageErrors };
  } finally {
    await page.close();
  }
}

function summarize(rows) {
  const mapRows = rows.filter(row => row.sourceKind === "map-fallback");
  const setRows = rows.filter(row => row.sourceKind === "active-set");

  const summarizeKind = group => ({
    samples: group.length,
    baselineTargetFoundSamples: group.filter(row => row.targetFoundCount > 0).length,
    candidateTargetFoundSamples: group.filter(row => row.targetFoundCount > 0).length,
    targetFirstAppearedByCall: group.map(row => row.firstTargetCall),
    medianFirstTargetCall: (() => {
      const found = group.map(row => row.firstTargetCall).filter(Number.isFinite).sort((a,b)=>a-b);
      return found.length ? found[Math.floor(found.length/2)] : null;
    })(),
    boundedCalls: group.every(row => row.calls.length === callsToCheck),
    iteratorRetained: group.every(row => row.iteratorRetained),
    sourceObjectRetained: group.every(row => row.sourceObjectRetained),
    targetFoundCount: group.map(row => row.targetFoundCount)
  });

  return {
    samples: rows.length,
    mapFallback: summarizeKind(mapRows),
    activeSet: summarizeKind(setRows),
    noBrowserPageErrors: rows.every(row => row.pageErrors.length === 0),
    raw: rows
  };
}

const temporaryFiles = [];
let baselineServer;
let candidateServer;
let browser;

try {
  temporaryFiles.push(await prepareRoot(baselineRoot, "baseline"));
  temporaryFiles.push(await prepareRoot(candidateRoot, "candidate"));
  baselineServer = startVite(baselineRoot, 4181);
  candidateServer = startVite(candidateRoot, 4182);
  await Promise.all([waitForServer(baselineServer), waitForServer(candidateServer)]);
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
  });

  const baselineRows = [];
  const candidateRows = [];
  for (let sample = 0; sample < samples; sample++) {
    const order = sample % 2 === 0
      ? [
          () => probeBuild(browser, "baseline", baselineServer, sample, false),
          () => probeBuild(browser, "candidate", candidateServer, sample, false),
          () => probeBuild(browser, "baseline", baselineServer, sample, true),
          () => probeBuild(browser, "candidate", candidateServer, sample, true)
        ]
      : [
          () => probeBuild(browser, "candidate", candidateServer, sample, true),
          () => probeBuild(browser, "baseline", baselineServer, sample, true),
          () => probeBuild(browser, "candidate", candidateServer, sample, false),
          () => probeBuild(browser, "baseline", baselineServer, sample, false)
        ];

    for (const run of order) {
      const result = await run();
      (result.build === "baseline" ? baselineRows : candidateRows).push(result);
    }
  }

  const baseline = summarize(baselineRows);
  const candidate = summarize(candidateRows);
  const gates = {
    baselineMapScanStarvesTail: baseline.mapFallback.raw.every(row => row.firstTargetCall === null),
    candidateMapScanFindsTailByThirdCall: candidate.mapFallback.raw.every(row =>
      row.firstTargetCall === 3 && row.targetFoundCount === 1
    ),
    baselineActiveSetScanStarvesTail: baseline.activeSet.raw.every(row => row.firstTargetCall === null),
    candidateActiveSetScanFindsTailByThirdCall: candidate.activeSet.raw.every(row =>
      row.firstTargetCall === 3 && row.targetFoundCount === 1
    ),
    fixedComputeBudgetPreserved: candidate.raw.every(row =>
      row.calls.length === callsToCheck &&
      row.calls.every(call => call.candidates <= scanBudget)
    ),
    sourceAndIteratorBoundedState: candidate.raw.every(row =>
      row.sourceObjectRetained && row.iteratorRetained && row.cursorSourceSize === graphSize
    ),
    noBrowserPageErrors: baseline.noBrowserPageErrors && candidate.noBrowserPageErrors
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baselineSha,
    candidateHead: process.env.GITHUB_SHA || "local-working-tree",
    design: "Paired Chromium A/B of the actual AutonomousThoughtSelector.gatherCandidateInquiries() source module. A graph contains 119 stable nodes followed by one high-uncertainty target. Six consecutive calls run with the same graph and fixed 40-node per-call scan budget. Both Map fallback and active Set paths are tested. Seven sequential alternating-order samples.",
    graph: {
      nodes: graphSize,
      eligibleTargetIndexZeroBased: hiddenTargetIndex,
      fixedScanBudget: scanBudget,
      callsPerSample: callsToCheck
    },
    baseline,
    candidate,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    interpretation: "The original scan restarts at the first 40 Map/Set entries on every thought-selection cycle, so an eligible target behind the prefix is never surfaced. A retained native Map/Set iterator advances by at most 40 entries each call and reaches the target on call three without an unbounded scan or copied array.",
    limitations: [
      "Uses production source modules through Vite and Chromium, but unrelated cognitive candidate generators are disabled in the fixture.",
      "The test uses a static graph and does not model concurrent graph mutation during iterator traversal.",
      "Candidate lint/type-check and production build are still required."
    ]
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: {
      mapTargetStarvation: baseline.mapFallback.raw.every(row => row.firstTargetCall === null),
      activeSetTargetStarvation: baseline.activeSet.raw.every(row => row.firstTargetCall === null)
    },
    candidate: {
      mapTargetFirstSeenByCall: candidate.mapFallback.medianFirstTargetCall,
      activeSetTargetFirstSeenByCall: candidate.activeSet.medianFirstTargetCall,
      fixedBudget: scanBudget
    },
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[graph-scan-fairness-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  for (const server of [baselineServer, candidateServer]) {
    if (server?.child && server.child.exitCode === null) {
      server.child.kill("SIGTERM");
    }
  }
  for (const file of temporaryFiles) {
    await fs.rm(file, { force: true }).catch(() => {});
  }
}
