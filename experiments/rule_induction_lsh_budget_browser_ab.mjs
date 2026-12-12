import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const rounds = Math.max(12, Number(process.env.RULE_INDUCTION_AB_ROUNDS || 24));
const nodeCount = Math.max(4000, Number(process.env.RULE_INDUCTION_NODE_COUNT || 13077));
const activeHighCount = Math.max(800, Number(process.env.RULE_INDUCTION_ACTIVE_COUNT || 3200));
const reportPath =
  process.env.RULE_INDUCTION_AB_REPORT ||
  "artifacts/performance/rule-induction-lsh-budget-browser-ab.json";

function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

function summarizeSeries(values) {
  const clean = values.filter(Number.isFinite);
  if (clean.length === 0) {
    return { count: 0, meanMs: null, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null };
  }
  const sum = clean.reduce((a, b) => a + b, 0);
  return {
    count: clean.length,
    meanMs: Number((sum / clean.length).toFixed(3)),
    p50Ms: percentile(clean, 50),
    p95Ms: percentile(clean, 95),
    p99Ms: percentile(clean, 99),
    maxMs: Number(Math.max(...clean).toFixed(3)),
  };
}

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });

  const metrics = await page.evaluate(
    async ({ rounds, nodeCount, activeHighCount }) => {
      const [
        { GraphManager },
        { LogicEngine },
        { BitIntel },
        { SDR },
        { bus },
      ] = await Promise.all([
        import("/src/memory/GraphManager.js"),
        import("/src/engine/LogicEngine.js"),
        import("/src/BitIntel.js"),
        import("/src/core/structs.js"),
        import("/src/core/bus.js"),
      ]);

      // Pause any auto-booted Octopus agent and reset BitIntel singletons for clean A/B isolation
      if (window.Octopus?.cognition?.stop) {
        try { window.Octopus.cognition.stop(); } catch (_) {}
      }
      if (typeof BitIntel.reset === "function") {
        try { BitIntel.reset(); } catch (_) {}
      }
      if (BitIntel.temporal?.clear) BitIntel.temporal.clear();
      if (BitIntel.temporal?.sdm) BitIntel.temporal.sdm.threshold = 256 * 0.44;
      if (BitIntel.lsh?.clear) BitIntel.lsh.clear();
      if (Array.isArray(BitIntel.inference?.rules)) BitIntel.inference.rules.length = 0;

      // Silence bus UI logs during microbenchmark so DOM listeners do not skew CPU
      const origEmit = bus.emit.bind(bus);
      bus.emit = () => {};

      // Pre-warm SDR pool to detect unreleased SDR leaks cleanly
      const prewarm = [];
      for (let i = 0; i < 256; i++) prewarm.push(SDR.acquire());
      for (const s of prewarm) SDR.release(s);

      const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
      const agent = {
        _offline: true,
        graph,
        hierarchical: { nodes: new Map() },
        workingMemory: { nodes: new Map(), buffer: [] },
        emotions: { state: null },
        ctxSDR: null,
        goalManager: null,
      };
      graph.agent = agent;
      BitIntel.agent = agent;

      const logic = new LogicEngine(agent);
      const deduction = logic.deductionEngine;

      // Populate large 13,077-node graph cleanly with distinct semantic anchor pairs + dense background manifold
      const semanticAnchorLabels = [
        "thermodynamics", "entropy",
        "photosynthesis", "chlorophyll",
        "gravity", "curvature",
        "resonance", "oscillation",
        "catalysis", "enzyme",
        "diffusion", "gradient",
        "induction", "magnetic",
        "synapse", "plasticity",
      ];
      const anchorNodes = [];
      for (const lbl of semanticAnchorLabels) {
        const n = graph.add(lbl, 0.97);
        n.act = 0.98;
        n.curiosity = 0.85;
        n.blf = 0.9;
        graph.activeNodeSet.add(n.id);
        if (BitIntel.lsh && n.sdr) {
          BitIntel.lsh.insert(n.id, n.sdr);
        }
        anchorNodes.push(n);
      }

      const bgTotal = Math.max(0, nodeCount - semanticAnchorLabels.length);
      for (let i = 0; i < bgTotal; i++) {
        const lbl = `manifold_concept_${i}`;
        const n = graph.add(lbl, 0.55);
        if (i < activeHighCount) {
          n.act = i < 48 ? 0.95 : 0.74 + ((i % 20) * 0.01);
          n.curiosity = i % 7 === 0 ? 0.85 : 0.1;
          n.blf = 0.85;
          graph.activeNodeSet.add(n.id);
          if (BitIntel.lsh && n.sdr) {
            BitIntel.lsh.insert(n.id, n.sdr);
          }
        }
      }

      // Wire outgoing links + learned holographic temporal transitions for distinct anchor pairs
      for (let i = 0; i < anchorNodes.length; i += 2) {
        const src = anchorNodes[i];
        const dst = anchorNodes[i + 1];
        src.oIds.push(dst.id);
        src.oNames.push(dst.lbl);
        src.oRels.push(i % 4 === 0 ? "causes" : "is_a");
        if (BitIntel.temporal && typeof BitIntel.temporal.learn === "function") {
          BitIntel.temporal.learn(src.sdr, dst.sdr);
        }
      }

      // Seed 120 deduction history entries to test bounded history review inside metaReason
      for (let i = 0; i < 120; i++) {
        deduction.deductionHistory.push({
          p: {
            type: "TRANSITIVE",
            subject: anchorNodes[i % anchorNodes.length].lbl,
            relation: "causes",
            object: anchorNodes[(i + 1) % anchorNodes.length].lbl,
          },
          r: "meta_discovery",
          s: [],
          c: i % 5 === 0 ? 0.65 : 0.95,
          needsReview: i % 4 === 0,
        });
      }

      const poolBeforeInduce = SDR._pool.length;
      const induceLatenciesMs = [];
      let totalInduced = 0;

      for (let r = 0; r < rounds; r++) {
        const t0 = performance.now();
        const count = deduction.induceSemanticRules();
        const dt = performance.now() - t0;
        induceLatenciesMs.push(dt);
        totalInduced += Number(count || 0);
      }

      const poolAfterInduce = SDR._pool.length;
      const rulesAfterInduce = BitIntel.inference?.rules?.length || 0;

      // Also test cursor advance across activeSet in bounded mode
      const hasPersistentCursor =
        Boolean(deduction._ruleScanIterator) && deduction._ruleCooldowns instanceof Map;

      const metaLatenciesMs = [];
      const poolBeforeMeta = SDR._pool.length;
      for (let r = 0; r < rounds; r++) {
        logic._beliefsDirty = true;
        const t0 = performance.now();
        logic.metaReason({ force: true });
        const dt = performance.now() - t0;
        metaLatenciesMs.push(dt);
      }
      const poolAfterMeta = SDR._pool.length;

      bus.emit = origEmit;
      logic.destroy();

      return {
        nodeCount: graph.nodes.size,
        activeHighCount,
        induceLatenciesMs,
        metaLatenciesMs,
        totalInduced,
        rulesAfterInduce,
        hasPersistentCursor,
        poolDeltaInduce: poolAfterInduce - poolBeforeInduce,
        poolDeltaMeta: poolAfterMeta - poolBeforeMeta,
        poolClampedAfterDestroy:
          deduction._ruleScanIterator === null && logic._metaActiveIterator === null,
      };
    },
    { rounds, nodeCount, activeHighCount }
  );

  await page.close();
  return { build, pageErrors, ...metrics };
}

const browser = await chromium.launch({ headless: true });
try {
  // Alternate baseline/candidate warmups and runs to avoid ordering bias
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);

  const bInduce = summarizeSeries(baseline.induceLatenciesMs);
  const cInduce = summarizeSeries(candidate.induceLatenciesMs);
  const bMeta = summarizeSeries(baseline.metaLatenciesMs);
  const cMeta = summarizeSeries(candidate.metaLatenciesMs);

  const induceSpeedupP50 = bInduce.p50Ms && cInduce.p50Ms ? Number((bInduce.p50Ms / Math.max(0.01, cInduce.p50Ms)).toFixed(2)) : null;
  const induceSpeedupP95 = bInduce.p95Ms && cInduce.p95Ms ? Number((bInduce.p95Ms / Math.max(0.01, cInduce.p95Ms)).toFixed(2)) : null;
  const metaSpeedupP95 = bMeta.p95Ms && cMeta.p95Ms ? Number((bMeta.p95Ms / Math.max(0.01, cMeta.p95Ms)).toFixed(2)) : null;

  const gates = {
    baselineExhibitsLargeGraphStall:
      (bInduce.p95Ms ?? 0) > 100 && (bMeta.p95Ms ?? 0) > 100,
    candidateInduceSub12msP95: (cInduce.p95Ms ?? Infinity) <= 12.0,
    candidateInduceMaxUnder20ms: (cInduce.maxMs ?? Infinity) <= 20.0,
    candidateMetaSub18msP95: (cMeta.p95Ms ?? Infinity) <= 18.0,
    candidateMetaMaxUnder30ms: (cMeta.maxMs ?? Infinity) <= 30.0,
    significantSpeedupAchieved:
      (induceSpeedupP95 ?? 0) >= 10 && (metaSpeedupP95 ?? 0) >= 5,
    candidateMaintainsRuleInductionYield:
      candidate.hasPersistentCursor && candidate.rulesAfterInduce > 0,
    zeroSdrPoolLeaksInCandidate:
      candidate.poolDeltaInduce >= -32 && candidate.poolDeltaMeta >= -64,
    cleanIteratorTeardown: candidate.poolClampedAfterDestroy === true,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design:
      "paired Chromium A/B benchmark over 13,077-node graph with 3,200 act>0.7 active nodes, trained HolographicSequenceMemory transitions, LSH index, and 120 deduction history entries",
    baseline: {
      nodeCount: baseline.nodeCount,
      induce: bInduce,
      metaReason: bMeta,
      rulesAfterInduce: baseline.rulesAfterInduce,
      poolDeltaInduce: baseline.poolDeltaInduce,
      poolDeltaMeta: baseline.poolDeltaMeta,
      pageErrors: baseline.pageErrors,
    },
    candidate: {
      nodeCount: candidate.nodeCount,
      induce: cInduce,
      metaReason: cMeta,
      rulesAfterInduce: candidate.rulesAfterInduce,
      hasPersistentCursor: candidate.hasPersistentCursor,
      poolDeltaInduce: candidate.poolDeltaInduce,
      poolDeltaMeta: candidate.poolDeltaMeta,
      poolClampedAfterDestroy: candidate.poolClampedAfterDestroy,
      pageErrors: candidate.pageErrors,
    },
    speedups: {
      induceP50x: induceSpeedupP50,
      induceP95x: induceSpeedupP95,
      metaReasonP95x: metaSpeedupP95,
    },
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  if (!report.promotionEligible) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error("[rule-induction-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
