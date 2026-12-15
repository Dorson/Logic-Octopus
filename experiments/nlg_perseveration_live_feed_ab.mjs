#!/usr/bin/env node
/**
 * Paired Real-Chromium Benchmark: NLG POS-Filtered Semantic Clouds & Orthogonal Novelty Repulsion
 *
 * Usage:
 *   node experiments/nlg_perseveration_live_feed_ab.mjs --mode=baseline
 *   node experiments/nlg_perseveration_live_feed_ab.mjs --mode=candidate
 *
 * Strictly external to src/ so the production runtime stays lean.
 */
import fs from "node:fs";
import path from "node:path";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  ({ chromium } = await import("/usr/local/share/bun-global/node_modules/playwright/index.mjs"));
}

const args = new Set(process.argv.slice(2));
const modeArg = process.argv.find((a) => a.startsWith("--mode="))?.split("=")[1] || (args.has("--baseline") ? "baseline" : "candidate");
const APP_URL = process.env.LOCAL_APP_URL || "http://127.0.0.1:3000";
const BASELINE_OUT = process.env.NLG_BASELINE_REPORT_PATH || "artifacts/flywheel/nlg-perseveration-baseline.json";
const AB_OUT = process.env.NLG_AB_REPORT_PATH || "artifacts/flywheel/nlg-perseveration-ab.json";

function percentile(values, p) {
  if (!values || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

async function launchBrowser() {
  const defaultExec = chromium.executablePath();
  const fallbackExec = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
  const executablePath = fs.existsSync(defaultExec)
    ? defaultExec
    : (fs.existsSync(fallbackExec) ? fallbackExec : undefined);

  return chromium.launch({
    headless: true,
    executablePath,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
}

async function probeBrowser(label) {
  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(90000);

  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      if (!txt.includes("WebSocket") && !txt.includes("ERR_CONNECTION_REFUSED")) {
        pageErrors.push(`console.error: ${txt}`);
      }
    }
  });

  const tBoot0 = performance.now();
  await page.goto(`${APP_URL}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(
    () => Boolean(
      window.Octopus &&
      window.Octopus._booted &&
      window.Octopus.thoughtChain &&
      window.Octopus.cognition &&
      window.Octopus.globalWorkspace &&
      window.Octopus.selfTest
    ),
    null,
    { timeout: 60000 }
  );
  const bootTimeMs = Number((performance.now() - tBoot0).toFixed(1));

  // Clear log buffer view cleanly? Keep booted feed lines AND observe 10 seconds of autonomous ticks + thought loops
  await page.waitForTimeout(9500);

  // Run controlled autonomous thought-chain cycles & workspace ignitions on live graph
  const controlledAudit = await page.evaluate(async () => {
    const a = window.Octopus;
    const { SDR } = await import("/src/core/structs.js");
    const { BitwiseSemanticCloud } = await import("/src/intel/BitwiseSemanticCloud.js");
    const { NaturalLanguageSynthesizer } = await import("/src/cognition/NaturalLanguageSynthesizer.js");
    const { FocusedThoughtChainEngine } = await import("/src/engine/FocusedThoughtChainEngine.js");

    const poolStart = SDR._pool ? SDR._pool.length : 0;

    // 1. Live prose thought-chain prompts + continuous thought loop
    const prompts = [
      "How do boundary conditions shape adaptive system stability",
      "Compare memory consolidation with semantic graph compression",
      "Explain why causal invariant discovery matters for autonomous reasoning",
      "What happens when opposing constraints act on a single system",
      "Describe how empirical evidence resolves theoretical ambiguity",
      "Catalog memory directory for active artifacts",
    ];

    const thoughtLatenciesMs = [];
    const cloudLatenciesMs = [];
    const thoughtOutputs = [];

    for (const p of prompts) {
      const tc0 = performance.now();
      const tcRes = await a.thoughtChain.formulateThoughtChain(p, { maxPasses: 3 });
      thoughtLatenciesMs.push(Number((performance.now() - tc0).toFixed(3)));

      const conclusion = String(tcRes?.conclusionText || tcRes?.conclusion || a.thoughtChain?.lastConclusion?.conclusionText || "");
      const nextSeed = String(tcRes?.nextThoughtSeed || a.thoughtChain?.lastConclusion?.nextThoughtSeed || "");
      const distilled = FocusedThoughtChainEngine.distillCoreConcept(p);

      const cl0 = performance.now();
      const clouds = BitwiseSemanticCloud.distillGrammaticalClouds(p, a.graph, { domain: "global_workspace" });
      const cloudSent = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(p, a.graph, {
        domain: "global_workspace",
        focalContext: p,
      });
      cloudLatenciesMs.push(Number((performance.now() - cl0).toFixed(3)));

      thoughtOutputs.push({
        prompt: p,
        distilled,
        conclusion,
        nextSeed,
        cloudSent,
        cloudObjects: (clouds.objects || []).slice(0, 6),
        cloudRelated: (clouds.relatedConcepts || []).slice(0, 6),
      });
    }

    // 2. Run 6 continuous thought loop steps + observe topic & seed rotation
    const continuousSeeds = [];
    const continuousConclusions = [];
    for (let i = 0; i < 6; i++) {
      const tc0 = performance.now();
      const res = await a.thoughtChain.stepContinuousThoughtLoop();
      thoughtLatenciesMs.push(Number((performance.now() - tc0).toFixed(3)));
      if (res?.nextThoughtSeed || res?.nextSeed) continuousSeeds.push(res.nextThoughtSeed || res.nextSeed);
      if (res?.conclusionText || res?.conclusion) continuousConclusions.push(res.conclusionText || res.conclusion);
    }

    // 3. Test known word-salad vectors directly (verbs, rare off-domain nouns, unknown adjectives, compounds)
    const suspectTerms = [
      "divulge", "compare", "stabilizes", "epizootic", "dumper", "garbagecollection",
      "preponderance", "peptide", "kprobe", "coherent", "causal", "adaptive",
    ];
    const validNominalChecks = {};
    const groundedAdjChecks = {};
    for (const term of suspectTerms) {
      validNominalChecks[term] = NaturalLanguageSynthesizer._isValidNominalConcept(term);
      groundedAdjChecks[term] = NaturalLanguageSynthesizer._groundAdjectivalConcept(term, false);
    }

    // 4. Test repeated-concept GlobalWorkspace anti-rumination rotation (same goal repeated 6x)
    const savedGoal = a.metaprocess?.goalManager?.getCurrentGoal();
    const workspaceLatenciesMs = [];
    const workspaceConceptsUsed = [];
    const traceStartIdx = a.globalWorkspace.episodicTrace?.length || 0;
    if (a.globalWorkspace) {
      for (let i = 0; i < 6; i++) {
        a.globalWorkspace.submitCandidate("LiveAuditModule", a.ctxSDR, 0.98, 0.92, "adaptive cognition");
        const tw0 = performance.now();
        a.globalWorkspace.orchestrate();
        workspaceLatenciesMs.push(Number((performance.now() - tw0).toFixed(3)));
      }
      if (Array.isArray(a.globalWorkspace._recentGroundedConcepts)) {
        workspaceConceptsUsed.push(...a.globalWorkspace._recentGroundedConcepts.slice(-6));
      }
    }

    // Capture pre-SelfTest governor stats and return controlled results BEFORE SelfTest fault injections
    const preTestGovernorStatus = a.governor?.getStatus?.() || null;
    const poolEnd = SDR._pool ? SDR._pool.length : 0;

    return {
      poolStart,
      poolEnd,
      poolDelta: poolEnd - poolStart,
      thoughtLatenciesMs,
      cloudLatenciesMs,
      workspaceLatenciesMs,
      thoughtOutputs,
      continuousSeeds,
      continuousConclusions,
      validNominalChecks,
      groundedAdjChecks,
      workspaceConceptsUsed,
      savedGoalDesc: savedGoal?.desc || null,
      governorStatus: preTestGovernorStatus,
      selectorMetrics: {
        visitedSignatures: a.thoughtSelector?.visitedSignatures?.length || 0,
        lastReason: a.thoughtSelector?.lastSelectedInquiry ? "SELECTED" : "QUIESCENT",
      },
    };
  });

  // Flush decoupled UI queue BEFORE SelfTests inject intentional fault-simulation logs
  await page.waitForTimeout(500);

  // 6. Live Feed DOM & NLG Word-Salad Quality Audit (Real Autonomous Feed + Controlled Synthesis)
  const liveFeedAudit = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll("#terminal-log .t-msg"));
    const lines = nodes.map((n) => (n.textContent || "").trim()).filter(Boolean);
    const normalized = lines.map((s) =>
      s.replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").trim().toLowerCase()
    );
    const uniqueNormalized = new Set(normalized);

    const perseverationLogs = lines.filter((s) => /Cognitive Perseveration Detected/i.test(s));
    const governorNoOpLogs = lines.filter((s) =>
      /\[Cognitive Governor\]\s*Injected (?:No-Op Cycle|State-Reset)/i.test(s)
    );

    const gwLines = lines.filter((s) => /^Global Workspace:\s*Ignition in/i.test(s));
    const gwNormalized = new Set(gwLines.map((s) => s.toLowerCase().replace(/\s+/g, " ").trim()));

    const textCorpus = [
      ...lines,
    ];

    const verbInNounSlotPattern = /\b(?:a|an)\s+(?:divulge|compare|stabilize|stabilizes|coordinate|coordinates|evolve|evolves|emerge|emerges|clarify|clarifies|confirm|confirms|eliminate|eliminates|preserve|preserves|reconcile|reconciles|absorb|absorbs|modulate|modulates|generate|generates|synthesize|synthesizes)\b/gi;
    const unsegmentedCompoundPattern = /\b(?:garbagecollection|memoryconsolidation|knowledgegraph|thoughtchain|workingmemory|bitwisesemantic|semanticcloud|adaptivecognition|causaldiscovery)\b/gi;
    const blindSuffixPattern = /\bepizootic\s+(?:trajectories|dynamics)\b/gi;
    const offDomainTokenPattern = /\b(?:dumper|preponderance|kprobe|peptide|pergola|torso|chattels|mitm)\b/gi;

    const verbInNounSlotMatches = [];
    const unsegmentedMatches = [];
    const blindSuffixMatches = [];
    const offDomainMatches = [];

    for (const line of lines) {
      const vHits = line.match(verbInNounSlotPattern);
      if (vHits) verbInNounSlotMatches.push({ line: line.slice(0, 180), hits: vHits });
      const uHits = line.match(unsegmentedCompoundPattern);
      if (uHits) unsegmentedMatches.push({ line: line.slice(0, 180), hits: uHits });
      const bHits = line.match(blindSuffixPattern);
      if (bHits) blindSuffixMatches.push({ line: line.slice(0, 180), hits: bHits });
      const oHits = line.match(offDomainTokenPattern);
      if (oHits) offDomainMatches.push({ line: line.slice(0, 180), hits: oHits });
    }

    return {
      totalFeedLines: lines.length,
      uniqueFeedLinesCount: uniqueNormalized.size,
      repetitionRatio: lines.length > 0 ? Number((1 - uniqueNormalized.size / lines.length).toFixed(4)) : 0,
      perseverationLogCount: perseverationLogs.length,
      governorNoOpCount: governorNoOpLogs.length,
      gwIgnitionCount: gwLines.length,
      gwUniqueRatio: gwLines.length > 0 ? Number((gwNormalized.size / gwLines.length).toFixed(4)) : 1,
      verbInNounSlotFeedHits: verbInNounSlotMatches.length,
      verbInNounSlotSamples: verbInNounSlotMatches.slice(0, 5),
      unsegmentedFeedHits: unsegmentedMatches.length,
      unsegmentedSamples: unsegmentedMatches.slice(0, 5),
      blindSuffixFeedHits: blindSuffixMatches.length,
      offDomainFeedHits: offDomainMatches.length,
      offDomainSamples: offDomainMatches.slice(0, 5),
      recentLines: lines.slice(-15),
    };
  });

  // 5. Run targeted SelfTest suite phases on live booted instance (pause background metabolic ticks during atomic checks)
  controlledAudit.selfTestResults = await page.evaluate(async () => {
    const a = window.Octopus;
    const prevPaused = Boolean(a._metabolicPaused);
    a._metabolicPaused = true;
    const targetPhasePrefixes = [
      "Phase 625:",
      "Phase 637:",
      "Phase 641:",
      "Phase 642:",
      "Phase 647:",
      "Phase 648:",
      "Phase 649:",
      "Phase 650:",
      "Perseveration De-trapping",
    ];
    const selfTestResults = [];
    try {
      for (const prefix of targetPhasePrefixes) {
        const testObj = (a.selfTest?.tests || []).find((t) => String(t.name || "").includes(prefix));
        if (!testObj) {
          selfTestResults.push({ name: prefix, found: false, passed: false, error: "Test not found" });
          continue;
        }
        try {
          const msg = await testObj.fn(a);
          selfTestResults.push({ name: testObj.name, found: true, passed: true, message: String(msg || "").slice(0, 180) });
        } catch (err) {
          selfTestResults.push({ name: testObj.name, found: true, passed: false, error: String(err?.message || err) });
        }
      }
    } finally {
      a._metabolicPaused = prevPaused;
    }
    return selfTestResults;
  });

  // Also scan controlled thoughtOutputs & grounded checks for quality defects
  const nlgQualityAudit = (() => {
    const truncatedDistills = [];
    const verbInNounSlotOutputs = [];
    const unsegmentedOutputs = [];
    const offDomainOutputs = [];

    const verbInNounSlotRegex = /\b(?:a|an)\s+(?:divulge|compare|stabilize|stabilizes|coordinate|coordinates|evolve|evolves|emerge|emerges|clarify|clarifies|confirm|confirms|eliminate|eliminates|preserve|preserves|reconcile|reconciles|absorb|absorbs)\b/i;
    const unsegmentedRegex = /\b(?:garbagecollection|memoryconsolidation|knowledgegraph|thoughtchain)\b/i;
    const offDomainRegex = /\b(?:dumper|preponderance|kprobe|peptide|pergola|torso|chattels)\b/i;

    for (const item of controlledAudit.thoughtOutputs) {
      if (/\b(?:shape|act|matter|allow|modulate|constrain|preserve)\s+(?:adaptive|systemic|dynamic|causal|coherent)\s*$/i.test(item.distilled) ||
          /\b(?:shape|act|matter|allow|modulate|constrain|preserve)\s*$/i.test(item.distilled)) {
        truncatedDistills.push({ prompt: item.prompt, distilled: item.distilled });
      }
      const combined = `${item.conclusion} ${item.nextSeed} ${item.cloudSent}`;
      if (verbInNounSlotRegex.test(combined)) verbInNounSlotOutputs.push(combined);
      if (unsegmentedRegex.test(combined)) unsegmentedOutputs.push(combined);
      if (offDomainRegex.test(combined)) offDomainOutputs.push(combined);
    }

    return {
      truncatedDistillCount: truncatedDistills.length,
      truncatedDistills,
      verbInNounSlotOutputCount: verbInNounSlotOutputs.length,
      unsegmentedOutputCount: unsegmentedOutputs.length,
      offDomainOutputCount: offDomainOutputs.length,
      epizooticNominalAccepted: Boolean(controlledAudit.validNominalChecks["epizootic"]),
      divulgeNominalAccepted: Boolean(controlledAudit.validNominalChecks["divulge"]),
      compareNominalAccepted: Boolean(controlledAudit.validNominalChecks["compare"]),
      garbagecollectionNominalAccepted: Boolean(controlledAudit.validNominalChecks["garbagecollection"]),
      epizooticBlindGround: controlledAudit.groundedAdjChecks["epizootic"],
    };
  })();

  await browser.close();

  const phase649Result = controlledAudit.selfTestResults.find((r) => r.name.includes("Phase 649"));
  const selfTestsPassed = controlledAudit.selfTestResults.filter((r) => r.passed).length;

  const uniqueWsConcepts = new Set(
    (controlledAudit.workspaceConceptsUsed || []).map((c) => String(c || "").toLowerCase().trim()).filter(Boolean)
  );

  const gates = {
    zeroPageErrors: pageErrors.length === 0,
    phase649Passed: Boolean(phase649Result?.passed),
    allTargetSelfTestsPassed: selfTestsPassed === controlledAudit.selfTestResults.length,
    zeroTruncatedDistills: nlgQualityAudit.truncatedDistillCount === 0,
    rejectsVerbAndCompoundNominals: !nlgQualityAudit.divulgeNominalAccepted &&
      !nlgQualityAudit.compareNominalAccepted &&
      !nlgQualityAudit.garbagecollectionNominalAccepted,
    noBlindUnknownAdjSuffixHallucination: nlgQualityAudit.epizooticBlindGround === "epizootic",
    zeroPerseverationLoopsInLiveFeed: liveFeedAudit.perseverationLogCount === 0,
    zeroGovernorNoOpFlooding: liveFeedAudit.governorNoOpCount === 0,
    zeroVerbInNounSlotDefects: liveFeedAudit.verbInNounSlotFeedHits === 0 && nlgQualityAudit.verbInNounSlotOutputCount === 0,
    zeroUnsegmentedCompoundLeaks: liveFeedAudit.unsegmentedFeedHits === 0 && nlgQualityAudit.unsegmentedOutputCount === 0,
    zeroOffDomainWordSaladLeaks: liveFeedAudit.offDomainFeedHits === 0 && nlgQualityAudit.offDomainOutputCount === 0,
    workspaceRotationDiversity: uniqueWsConcepts.size >= 2 || controlledAudit.workspaceConceptsUsed.length < 3,
    thoughtChainP95Under150ms: percentile(controlledAudit.thoughtLatenciesMs, 95) < 150,
    semanticCloudP95Under25ms: percentile(controlledAudit.cloudLatenciesMs, 95) < 25,
  };

  return {
    label,
    timestamp: new Date().toISOString(),
    bootTimeMs,
    pageErrors,
    latenciesMs: {
      thoughtChainP50: percentile(controlledAudit.thoughtLatenciesMs, 50),
      thoughtChainP95: percentile(controlledAudit.thoughtLatenciesMs, 95),
      semanticCloudP50: percentile(controlledAudit.cloudLatenciesMs, 50),
      semanticCloudP95: percentile(controlledAudit.cloudLatenciesMs, 95),
      workspaceOrchestrateP50: percentile(controlledAudit.workspaceLatenciesMs, 50),
      workspaceOrchestrateP95: percentile(controlledAudit.workspaceLatenciesMs, 95),
    },
    selfTests: {
      passed: selfTestsPassed,
      total: controlledAudit.selfTestResults.length,
      results: controlledAudit.selfTestResults,
    },
    liveFeedAudit,
    nlgQualityAudit,
    controlledSample: {
      poolDelta: controlledAudit.poolDelta,
      workspaceConceptsUsed: controlledAudit.workspaceConceptsUsed,
      governorStatus: controlledAudit.governorStatus,
      continuousSeeds: controlledAudit.continuousSeeds,
      thoughtOutputs: controlledAudit.thoughtOutputs,
    },
    gates,
    passedGateCount: Object.values(gates).filter(Boolean).length,
    totalGateCount: Object.keys(gates).length,
  };
}

async function main() {
  const mode = modeArg === "baseline" ? "baseline" : "candidate";
  const result = await probeBrowser(mode);

  const outRel = mode === "baseline" ? BASELINE_OUT : AB_OUT;
  const outAbs = path.resolve(outRel);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });

  if (mode === "baseline") {
    fs.writeFileSync(outAbs, JSON.stringify(result, null, 2));
    console.log(`[baseline] Saved immutable baseline report to ${outRel}`);
    console.log(JSON.stringify({
      gatesPassed: `${result.passedGateCount}/${result.totalGateCount}`,
      selfTests: `${result.selfTests.passed}/${result.selfTests.total}`,
      perseverationLogs: result.liveFeedAudit.perseverationLogCount,
      governorNoOps: result.liveFeedAudit.governorNoOpCount,
      repetitionRatio: result.liveFeedAudit.repetitionRatio,
      truncatedDistills: result.nlgQualityAudit.truncatedDistillCount,
      nlgDefects: {
        epizooticBlindGround: result.nlgQualityAudit.epizooticBlindGround,
        divulgeNominalAccepted: result.nlgQualityAudit.divulgeNominalAccepted,
        compareNominalAccepted: result.nlgQualityAudit.compareNominalAccepted,
        garbagecollectionNominalAccepted: result.nlgQualityAudit.garbagecollectionNominalAccepted,
        verbInNounSlotFeedHits: result.liveFeedAudit.verbInNounSlotFeedHits,
        offDomainFeedHits: result.liveFeedAudit.offDomainFeedHits,
      },
      latenciesMs: result.latenciesMs,
    }, null, 2));
    return;
  }

  let baseline = null;
  const baselineAbs = path.resolve(BASELINE_OUT);
  if (fs.existsSync(baselineAbs)) {
    baseline = JSON.parse(fs.readFileSync(baselineAbs, "utf8"));
  }

  const comparison = {
    mode: "candidate_vs_baseline",
    timestamp: new Date().toISOString(),
    baseline: baseline || null,
    candidate: result,
    deltas: baseline ? {
      gateImprovement: result.passedGateCount - baseline.passedGateCount,
      perseverationLogDelta: result.liveFeedAudit.perseverationLogCount - baseline.liveFeedAudit.perseverationLogCount,
      governorNoOpDelta: result.liveFeedAudit.governorNoOpCount - baseline.liveFeedAudit.governorNoOpCount,
      repetitionRatioDelta: Number((result.liveFeedAudit.repetitionRatio - baseline.liveFeedAudit.repetitionRatio).toFixed(4)),
      truncatedDistillDelta: result.nlgQualityAudit.truncatedDistillCount - baseline.nlgQualityAudit.truncatedDistillCount,
      thoughtChainP95DeltaMs: Number((result.latenciesMs.thoughtChainP95 - baseline.latenciesMs.thoughtChainP95).toFixed(3)),
      semanticCloudP95DeltaMs: Number((result.latenciesMs.semanticCloudP95 - baseline.latenciesMs.semanticCloudP95).toFixed(3)),
    } : null,
  };

  fs.writeFileSync(outAbs, JSON.stringify(comparison, null, 2));
  console.log(`[candidate] Saved A/B comparison report to ${outRel}`);
  console.log(JSON.stringify({
    gatesPassed: `${result.passedGateCount}/${result.totalGateCount}`,
    gates: result.gates,
    selfTests: `${result.selfTests.passed}/${result.selfTests.total}`,
    deltas: comparison.deltas,
    latenciesMs: result.latenciesMs,
  }, null, 2));

  if (result.passedGateCount !== result.totalGateCount) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("[nlg_perseveration_live_feed_ab] Fatal:", err);
  process.exit(1);
});
