import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const target = (process.env.PAGES_URL || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const reportPath = process.env.QA_GRAPH_SNAPSHOT_OUT ||
  "artifacts/fact-state/qa-candidate-graph-snapshot.json";
const bootTimeoutMs = Number(process.env.QA_GRAPH_BOOT_TIMEOUT_MS) || 180000;
const PREFIX_LIMIT = 65;

const isEligibleLabel = (label) => {
  if (!label || typeof label !== "string") return false;
  const value = label.trim();
  if (value.length < 3 || value.length > 64) return false;
  if (/_/.test(value) || /\d$/.test(value)) return false;
  if (/^(?:file:|tool:|affordance:|macro_|syn_|bit_|oct_|sentence:|flywheel_|meta_domain|invariant_|octet_forest|concept\s*\(|hash_)/i.test(value)) return false;
  if (/^(?:fulfill|fulfills|fulfilled|fulfil|assess|assesses|assessed|nuclear|internal|external|reciprocal|socrates|plato|aristotle|sheldon|allah)$/i.test(value)) return false;
  return true;
};

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const pageErrors = [];
page.on("pageerror", error => pageErrors.push(String(error?.message || error)));

try {
  await page.goto(target, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => {
    const agent = window.Octopus;
    return Boolean(agent && agent._booted === true && agent.graph?.nodes instanceof Map);
  }, null, { timeout: bootTimeoutMs });

  const snapshot = await page.evaluate(({ prefixLimit }) => {
    const agent = window.Octopus;
    const graph = agent?.graph;
    const nodes = graph?.nodes;
    if (!(nodes instanceof Map)) throw new Error("Agent graph Map is unavailable after boot.");

    const eligible = [];
    const eligibleIds = new Set();
    const eligibleLabelRanks = new Map();
    for (const [id, node] of nodes.entries()) {
      if (!node || ((node.flags || 0) & 64) !== 0) continue;
      const label = String(node.lbl || "").trim();
      if (label.length < 3 || label.length > 64 || /_/.test(label) || /\d$/.test(label)) continue;
      if (/^(?:file:|tool:|affordance:|macro_|syn_|bit_|oct_|sentence:|flywheel_|meta_domain|invariant_|octet_forest|concept\s*\(|hash_)/i.test(label)) continue;
      if (/^(?:fulfill|fulfills|fulfilled|fulfil|assess|assesses|assessed|nuclear|internal|external|reciprocal|socrates|plato|aristotle|sheldon|allah)$/i.test(label)) continue;
      const rank = eligible.length;
      eligible.push({ id, label });
      eligibleIds.add(id);
      if (!eligibleLabelRanks.has(label)) eligibleLabelRanks.set(label, rank);
    }

    const prefixLabels = new Set(eligible.slice(0, prefixLimit).map(item => item.label));
    const uniqueLinkedTargetIds = new Set();
    const uniqueLateTargetIds = new Set();
    const subjectsWithEdges = new Set();
    const subjectsWithLateTargets = new Set();
    const relationTypes = new Set();
    const rankBuckets = { "0-64": 0, "65-127": 0, "128-255": 0, "256+": 0, "unranked": 0 };
    let outgoingArcCount = 0;
    let validEligibleEdgeCount = 0;
    let danglingTargetCount = 0;
    let ineligibleTargetCount = 0;
    let missingRelationCount = 0;
    let lateTargetEdgeCount = 0;

    for (const [subjectId, subject] of nodes.entries()) {
      if (!subject || ((subject.flags || 0) & 64) !== 0) continue;
      const subjectLabel = String(subject.lbl || "").trim();
      if (subjectLabel.length < 3 || subjectLabel.length > 64 || /_/.test(subjectLabel) || /\d$/.test(subjectLabel)) continue;
      if (/^(?:file:|tool:|affordance:|macro_|syn_|bit_|oct_|sentence:|flywheel_|meta_domain|invariant_|octet_forest|concept\s*\(|hash_)/i.test(subjectLabel)) continue;
      if (/^(?:fulfill|fulfills|fulfilled|fulfil|assess|assesses|assessed|nuclear|internal|external|reciprocal|socrates|plato|aristotle|sheldon|allah)$/i.test(subjectLabel)) continue;

      const ids = Array.isArray(subject.oIds) ? subject.oIds : [];
      const rels = Array.isArray(subject.oRels) ? subject.oRels : [];
      for (let index = 0; index < ids.length; index += 1) {
        outgoingArcCount += 1;
        const relation = String(rels[index] || "").trim().toLowerCase();
        if (!relation) missingRelationCount += 1;
        else relationTypes.add(relation);

        const targetId = ids[index];
        const targetNode = nodes.get(targetId);
        if (!targetNode) {
          danglingTargetCount += 1;
          continue;
        }
        const targetLabel = String(targetNode.lbl || "").trim();
        if (!targetLabel || ((targetNode.flags || 0) & 64) !== 0) {
          ineligibleTargetCount += 1;
          continue;
        }
        if (targetLabel.length < 3 || targetLabel.length > 64 || /_/.test(targetLabel) || /\d$/.test(targetLabel)) {
          ineligibleTargetCount += 1;
          continue;
        }
        if (/^(?:file:|tool:|affordance:|macro_|syn_|bit_|oct_|sentence:|flywheel_|meta_domain|invariant_|octet_forest|concept\s*\(|hash_)/i.test(targetLabel) ||
            /^(?:fulfill|fulfills|fulfilled|fulfil|assess|assesses|assessed|nuclear|internal|external|reciprocal|socrates|plato|aristotle|sheldon|allah)$/i.test(targetLabel)) {
          ineligibleTargetCount += 1;
          continue;
        }

        validEligibleEdgeCount += 1;
        uniqueLinkedTargetIds.add(targetId);
        subjectsWithEdges.add(subjectId);
        const rank = eligibleLabelRanks.get(targetLabel);
        if (rank === undefined) {
          rankBuckets.unranked += 1;
          uniqueLateTargetIds.add(targetId);
          subjectsWithLateTargets.add(subjectId);
          lateTargetEdgeCount += 1;
          continue;
        }
        if (rank < prefixLimit) rankBuckets["0-64"] += 1;
        else if (rank < 128) rankBuckets["65-127"] += 1;
        else if (rank < 256) rankBuckets["128-255"] += 1;
        else rankBuckets["256+"] += 1;

        if (!prefixLabels.has(targetLabel)) {
          lateTargetEdgeCount += 1;
          uniqueLateTargetIds.add(targetId);
          subjectsWithLateTargets.add(subjectId);
        }
      }
    }

    return {
      observationReadOnly: true,
      graphNodeCount: nodes.size,
      eligibleNodeCount: eligible.length,
      prefixLimit,
      distinctPrefixLabelCount: prefixLabels.size,
      outgoingArcCount,
      validEligibleEdgeCount,
      danglingTargetCount,
      ineligibleTargetCount,
      missingRelationCount,
      distinctRelationTypeCount: relationTypes.size,
      subjectsWithEligibleEdges: subjectsWithEdges.size,
      uniqueLinkedTargets: uniqueLinkedTargetIds.size,
      uniqueLinkedTargetsOutsidePrefix: uniqueLateTargetIds.size,
      subjectsWithTargetsOutsidePrefix: subjectsWithLateTargets.size,
      lateTargetEdgeCount,
      lateTargetEdgeShare: validEligibleEdgeCount
        ? Number((lateTargetEdgeCount / validEligibleEdgeCount).toFixed(4))
        : 0,
      targetRankBuckets: rankBuckets,
    };
  }, { prefixLimit: PREFIX_LIMIT });

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Read-only structural audit of the actual booted application graph. It reproduces the eligible-label ordering used by the QA candidate scan, then measures valid outgoing graph edges whose target labels fall outside the first 65 eligible labels. No graph nodes, edges, scores, or cognitive state are modified. No node labels or user content are persisted.",
    urlOrigin: new URL(target).origin,
    snapshot,
    pageErrors,
  };
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log("[qa-live-graph-snapshot] " + JSON.stringify(report, null, 2));
  if (snapshot.graphNodeCount === 0 || snapshot.eligibleNodeCount === 0) {
    throw new Error("Live graph snapshot has no eligible nodes; graph coverage cannot be assessed.");
  }
  if (pageErrors.length > 0) {
    throw new Error(`Browser page emitted ${pageErrors.length} error(s).`);
  }
} catch (error) {
  console.error("[qa-live-graph-snapshot] fatal:", error?.stack || error);
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify({
    status: "FAIL",
    generatedAt: new Date().toISOString(),
    error: error?.stack || String(error),
    pageErrors,
  }, null, 2));
  process.exitCode = 1;
} finally {
  await page.close().catch(() => {});
  await browser.close().catch(() => {});
}
