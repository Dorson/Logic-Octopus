import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const samples = Math.max(7, Number(process.env.EPISTEMIC_DISPATCH_SAMPLES || 7));
const reportPath = process.env.EPISTEMIC_DISPATCH_REPORT ||
  "artifacts/epistemic-grounding/dispatch-browser-ab.json";

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });

  const results = [];
  for (let sample = 0; sample < samples; sample++) {
    const result = await page.evaluate(async ({ sample }) => {
      const [
        { ReasoningEngine },
        { FocusedThoughtChainEngine },
        { SDR },
        { Sys },
        { VFS }
      ] = await Promise.all([
        import("/src/engine/ReasoningEngine.js"),
        import("/src/engine/FocusedThoughtChainEngine.js"),
        import("/src/core/structs.js"),
        import("/src/core/utils.js"),
        import("/src/vfs.js")
      ]);

      const originalRead = VFS.read;
      const originalWrite = VFS.write;
      const originalAppend = VFS.append;
      const term = `xqzvplorimetrydispatch${sample}`;

      const graph = {
        nodes: new Map(),
        // Match GraphManager.findId semantics used by conclusion synthesis:
        // accept a node ID, exact label, or a conservative substring label match.
        findId(labelOrId) {
          if (!labelOrId) return null;
          if (this.nodes.has(labelOrId)) return labelOrId;
          const target = String(labelOrId).toLowerCase().trim();
          for (const [id, node] of this.nodes) {
            if (node.lbl && node.lbl.toLowerCase() === target) return id;
          }
          for (const [id, node] of this.nodes) {
            if (node.lbl && (
              node.lbl.toLowerCase().includes(target) ||
              target.includes(node.lbl.toLowerCase())
            )) return id;
          }
          return null;
        },
        add(label) {
          const id = Sys.hash(String(label).toLowerCase());
          const node = {
            id,
            lbl: String(label),
            flags: 0,
            fam: 230,
            blf: 0.9,
            sdr: SDR.simHash(String(label))
          };
          this.nodes.set(id, node);
          return node;
        }
      };

      const agent = {
        _offline: true,
        ctxSDR: null,
        fitness: 0.5,
        graph
      };
      const thoughtChain = new FocusedThoughtChainEngine(agent);
      thoughtChain.probabilisticSelectMethod = () => "EPISTEMIC_GAP";
      // Isolate knowledge grounding from optional persistence / byproduct-learning services.
      // The real boundary evaluation, foraging, branch execution, revisions and synthesis run.
      thoughtChain.applyByproductLearning = async () => ({});
      agent.thoughtChain = thoughtChain;

      const reasoning = Object.create(ReasoningEngine.prototype);
      reasoning.agent = agent;

      VFS.read = async () => null;
      VFS.write = async () => true;
      VFS.append = async () => true;

      try {
        const prompt = `think about ${term}`;
        const firstResponse = await reasoning.handleConversation(prompt);
        const firstReport = thoughtChain.chainHistory.at(-1) || null;
        const firstNode = Array.from(graph.nodes.values())
          .find(node => node.lbl.toLowerCase() === term);

        const secondResponse = await reasoning.handleConversation(prompt);
        const secondReport = thoughtChain.chainHistory.at(-1) || null;
        const secondStep = secondReport?.steps?.find(step => step.concept?.toLowerCase() === term);

        const learningDesire = `Learn unknown concept: ${term}`;
        return {
          term,
          firstDispatchSucceeded: typeof firstResponse === "string" &&
            firstResponse.includes("Infinite Thought Flow"),
          secondDispatchSucceeded: typeof secondResponse === "string" &&
            secondResponse.includes("Infinite Thought Flow"),
          firstStepStage: firstReport?.steps?.find(step => step.concept?.toLowerCase() === term)?.stage ?? null,
          firstProtectedNodeCreated: Boolean(firstNode && (firstNode.flags & 32) !== 0),
          firstLearningDesireScheduled: String(firstReport?.nextThoughtSeed || "").includes(learningDesire),
          secondStepStage: secondStep?.stage ?? null,
          graphNodeCount: graph.nodes.size
        };
      } finally {
        VFS.read = originalRead;
        VFS.write = originalWrite;
        VFS.append = originalAppend;
      }
    }, { sample });

    results.push({ sample, ...result });
  }

  await page.close();
  return { build, results, pageErrors };
}

function summarize(result) {
  return {
    samples: result.results.length,
    dispatchFirstTurn: result.results.filter(x => x.firstDispatchSucceeded).length,
    dispatchSecondTurn: result.results.filter(x => x.secondDispatchSucceeded).length,
    firstTurnProtectedNodes: result.results.filter(x => x.firstProtectedNodeCreated).length,
    secondTurnAxiomPromotions: result.results.filter(x => x.secondStepStage === "AXIOM").length,
    secondTurnNonAxiom: result.results.filter(x => x.secondStepStage && x.secondStepStage !== "AXIOM").length,
    learningDesireScheduledAsNextSeed: result.results.filter(x => x.firstLearningDesireScheduled).length,
    pageErrors: result.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);
  const baselineSummary = summarize(baseline);
  const candidateSummary = summarize(candidate);

  const gates = {
    baselineDispatchesBothTurns: baselineSummary.dispatchFirstTurn === samples &&
      baselineSummary.dispatchSecondTurn === samples,
    candidateDispatchesBothTurns: candidateSummary.dispatchFirstTurn === samples &&
      candidateSummary.dispatchSecondTurn === samples,
    baselineAvoidsCrossTurnPromotion:
      baselineSummary.firstTurnProtectedNodes === 0 &&
      baselineSummary.secondTurnAxiomPromotions === 0 &&
      baselineSummary.secondTurnNonAxiom === samples &&
      baselineSummary.learningDesireScheduledAsNextSeed === samples,
    candidatePreventsCrossTurnPromotion:
      candidateSummary.firstTurnProtectedNodes === 0 &&
      candidateSummary.secondTurnAxiomPromotions === 0 &&
      candidateSummary.secondTurnNonAxiom === samples &&
      candidateSummary.learningDesireScheduledAsNextSeed === samples,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "paired Chromium A/B through ReasoningEngine.handleConversation -> real FocusedThoughtChainEngine.formulateThoughtChain; seven isolated two-turn samples per build; only optional byproduct persistence isolated",
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    raw: { baseline: baseline.results, candidate: candidate.results }
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));

  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[epistemic-dispatch-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
