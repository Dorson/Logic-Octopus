import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const reportPath = process.env.MDLF_AB_REPORT || "artifacts/mdlf-wisdom/browser-ab.json";

const ROOT_URL = (base) => base.replace(/\/topological_intelligence_experiment\.html$/, "").replace(/\/+$/, "") + "/";
const LAB_URL = (base) => base.replace(/\/+$/, "").endsWith(".html") ? base : `${base.replace(/\/+$/, "")}/topological_intelligence_experiment.html`;

async function probeBuild(browser, label, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(ROOT_URL(url), { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus.graph?.nodes?.size > 5000), { timeout: 60000 });
  await page.waitForTimeout(900);

  const metrics = await page.evaluate(async () => {
    const o = window.Octopus;
    const anti = o.antiHallucinationEngine || o.antiHallucination;

    // 1. Negation polarity vs real invariant violation tests
    const soundNegations = [
      "Thermal expansion does not increase material density.",
      "Entropy cannot spontaneously decrease in isolated closed systems.",
      "Consequences never precede physical causes.",
      "Suffering does not promote human flourishing.",
    ];
    let antiNegFalsePositives = 0;
    const negDetails = [];
    if (anti) {
      for (const s of soundNegations) {
        const res = anti.evaluateProposition(s);
        const bad = res.state === "BOTH";
        if (bad) antiNegFalsePositives++;
        negDetails.push({ s, belnap: res.state, reason: res.reason });
      }
    }
    const realViolationRes = anti
      ? anti.evaluateProposition("Heat causes material density to increase.")
      : null;

    // 2. Late-graph retrieval past index 32
    o.graph?.add?.("superconducting coherence minimizes ohmic dissipation", 0.92);
    const lateEvalRes = anti?.evaluateProposition?.("Superconducting coherence minimizes ohmic dissipation");
    const lateGraphMatch = lateEvalRes && lateEvalRes.posEvidence >= 0.45 ? lateEvalRes.state : null;

    // 3. Synchronized monotonic wisdom + confidence-shift contradiction bursts
    const entropyTrace = [];
    const flywheelWisdomTrace = [];
    const tsWisdomTrace = [];
    const synthT0 = performance.now();
    const pairs = [
      ["Coherent localization shrinks spread", "coherent regime", 0.72, "Diffusive chaos increases spread", "dissipative regime", 0.64],
      ["Local gradient guides transport", "low noise", 0.75, "Multimodal branches diverge", "high noise", 0.66],
      ["Bregman mirror bounds drift", "convex prior", 0.78, "Unconstrained jumps overshoot", "nonconvex spike", 0.70],
      ["Verified axiom resolves ambiguity", "empirical test", 0.82, "Unverified rumor injects drift", "noisy channel", 0.55],
      // Confidence-shifted re-synthesis on pair #1 (>=0.08 confidence change)
      ["Coherent localization shrinks spread", "coherent regime", 0.96, "Diffusive chaos increases spread", "dissipative regime", 0.32],
    ];
    const synthResults = [];
    for (let i = 0; i < pairs.length; i++) {
      const [s1, c1, p1, s2, c2, p2] = pairs[i];
      const r = o.dialecticFlywheel.synthesizeContradiction(
        { statement: s1, context: c1, confidence: p1 },
        { statement: s2, context: c2, confidence: p2 },
        "AdversarialProbe"
      );
      synthResults.push(r);
      entropyTrace.push(o.dialecticFlywheel.currentEntropy);
      flywheelWisdomTrace.push(o.dialecticFlywheel.wisdomScore);
      tsWisdomTrace.push(o.thoughtSelector?.wisdomScore ?? null);
    }
    const synthLatencyMs = Number((performance.now() - synthT0).toFixed(3));
    const shiftedReSynthesized = synthResults[4]?.duplicateBlocked === false;
    const wisdomSynchronized =
      o.thoughtSelector != null &&
      Math.abs((o.dialecticFlywheel?.wisdomScore ?? -1) - (o.thoughtSelector?.wisdomScore ?? -2)) < 1e-6;

    // Check monotonic entropy contraction across contradiction cycles
    let entropyViolations = 0;
    for (let i = 1; i < entropyTrace.length; i++) {
      if (entropyTrace[i] > entropyTrace[i - 1] + 1e-6) entropyViolations++;
    }

    // 4. Open-query NLG WordNet stub leak check against full 13k+ node browser graph
    const openQueries = [
      "Does dark matter emit X-rays?",
      "What does Phase 756 SOCM optimize?",
    ];
    const openReplies = [];
    for (const q of openQueries) {
      let text = "";
      if (typeof o.handleUser === "function") {
        const res = await o.handleUser(q);
        text = typeof res === "string" ? res : (res?.reply || res?.text || "");
      }
      openReplies.push({ query: q, text });
    }
    const scaffoldLeakCount = openReplies.filter((r) =>
      /\b(?:semantic prototype|synonymous octet|forest branch)\b/i.test(r.text)
    ).length;

    // 5. Phase 757 MDLF engine metrics
    const mdlfMounted = Boolean(o.mdlf && typeof o.mdlf.verifyGaussianMDLFExact === "function");
    const mdlfExact = mdlfMounted ? o.mdlf.verifyGaussianMDLFExact() : null;
    const mdlfAB = mdlfMounted ? o.mdlf.runMDLFGMMAB() : null;
    const mdlfVeto = mdlfMounted ? o.mdlf.quarantineFlare({ trials: 500 }) : null;
    const mdlfSpeed = mdlfMounted ? o.mdlf.benchmarkStepSpeed({ iterations: 50000 }) : null;

    return {
      antiNegFalsePositives,
      negDetails,
      realViolationQuarantined: realViolationRes?.quarantined === true,
      lateGraphMatch,
      shiftedReSynthesized,
      wisdomSynchronized,
      entropyTrace,
      flywheelWisdomTrace,
      tsWisdomTrace,
      entropyViolations,
      synthLatencyMs,
      openReplies,
      scaffoldLeakCount,
      mdlfMounted,
      mdlfExact,
      mdlfAB,
      mdlfVeto,
      mdlfSpeed,
    };
  });

  await page.goto(LAB_URL(url), { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(400);

  // 6. Interactive Card 123 check
  let card123 = null;
  const hasCard123 = (await page.locator("#btnMdlfExact").count()) > 0;
  if (hasCard123) {
    await page.click("#btnMdlfExact");
    const exactBadge = (await page.textContent("#mdlfBadge"))?.trim() || "";
    await page.click("#btnMdlfAB");
    const abBadge = (await page.textContent("#mdlfBadge"))?.trim() || "";
    await page.click("#btnMdlfWisdom");
    const wisdomBadge = (await page.textContent("#mdlfBadge"))?.trim() || "";
    await page.click("#btnMdlfVeto");
    const vetoBadge = (await page.textContent("#mdlfBadge"))?.trim() || "";
    await page.click("#btnMdlfSpeed");
    const speedBadge = (await page.textContent("#mdlfBadge"))?.trim() || "";
    const outputText = (await page.textContent("#mdlfOutput"))?.trim() || "";
    card123 = { exactBadge, abBadge, wisdomBadge, vetoBadge, speedBadge, outputText };
  }

  await context.close();
  return { label, pageErrors, hasCard123, metrics, card123 };
}

async function main() {
  const execPath = fs.existsSync("/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell")
    ? "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell"
    : undefined;
  const browser = await chromium.launch({ headless: true, ...(execPath ? { executablePath: execPath } : {}) });
  try {
    const [baseline, candidate] = await Promise.all([
      probeBuild(browser, "baseline", baselineUrl),
      probeBuild(browser, "candidate", candidateUrl),
    ]);

    const cm = candidate.metrics;
    const bm = baseline.metrics;
    const checks = {
      candidateZeroPageErrors: candidate.pageErrors.length === 0,
      candidateNegFalsePositivesEliminated: cm.antiNegFalsePositives === 0 && cm.antiNegFalsePositives <= bm.antiNegFalsePositives,
      candidateRealViolationsQuarantined: cm.realViolationQuarantined === true,
      candidateLateGraphResolved: Boolean(cm.lateGraphMatch),
      candidateShiftedEvidenceResynthesized: cm.shiftedReSynthesized === true,
      candidateWisdomSynchronized: cm.wisdomSynchronized === true,
      candidateZeroEntropyViolations: cm.entropyViolations === 0,
      candidateOpenQueriesZeroScaffoldLeaks: cm.scaffoldLeakCount === 0 && cm.scaffoldLeakCount <= bm.scaffoldLeakCount,
      candidateMdlfMounted: cm.mdlfMounted === true,
      candidateMdlfBregmanExact: cm.mdlfExact && Number(cm.mdlfExact.maxBregmanErr) < 1e-13,
      candidateMdlfBeatsSOCMCapture: (cm.mdlfAB?.mdlfCapture2 || 0) >= 95.0,
      candidateMdlfZeroWisdomViolations: cm.mdlfAB?.mdlfLyapViolations === 0 && cm.mdlfAB?.wisdomRegressionsMdlf === 0,
      candidateMdlfVeto500: cm.mdlfVeto?.vetoes === 500 && cm.mdlfVeto?.syncStallMs === 0,
      candidateMdlfUnder35Us: (cm.mdlfSpeed?.meanUs || 999) < 35.0,
      candidateCard123Interactive:
        Boolean(candidate.card123) &&
        candidate.card123.exactBadge.includes("MDLF EXACT:") &&
        candidate.card123.abBadge.includes("MDLF A/B:") &&
        candidate.card123.wisdomBadge.includes("WISDOM 20C:") &&
        candidate.card123.vetoBadge.includes("500/500 FLARES") &&
        candidate.card123.speedBadge.includes("MDLF SPEED:"),
    };

    const comparison = {
      baseline: {
        antiNegFalsePositives: bm.antiNegFalsePositives,
        lateGraphMatch: bm.lateGraphMatch,
        shiftedReSynthesized: bm.shiftedReSynthesized,
        wisdomSynchronized: bm.wisdomSynchronized,
        scaffoldLeakCount: bm.scaffoldLeakCount,
        openReplies: bm.openReplies,
        entropyTrace: bm.entropyTrace,
        flywheelWisdomTrace: bm.flywheelWisdomTrace,
        tsWisdomTrace: bm.tsWisdomTrace,
      },
      candidate: {
        antiNegFalsePositives: cm.antiNegFalsePositives,
        lateGraphMatch: cm.lateGraphMatch,
        shiftedReSynthesized: cm.shiftedReSynthesized,
        wisdomSynchronized: cm.wisdomSynchronized,
        scaffoldLeakCount: cm.scaffoldLeakCount,
        openReplies: cm.openReplies,
        entropyTrace: cm.entropyTrace,
        flywheelWisdomTrace: cm.flywheelWisdomTrace,
        tsWisdomTrace: cm.tsWisdomTrace,
        mdlf1NfePct: cm.mdlfAB?.mdlfCapture1,
        mdlf2NfePct: cm.mdlfAB?.mdlfCapture2,
        mdlfViolations: cm.mdlfAB?.mdlfLyapViolations,
        mdlfWisdomGainRatio: cm.mdlfAB?.mdlfWisdomGainRatio,
        mdlfSpeedUs: cm.mdlfSpeed?.meanUs,
      },
      checks,
    };

    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify({ baseline, candidate, comparison }, null, 2));
    console.log(JSON.stringify(comparison, null, 2));

    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    if (failed.length > 0) {
      throw new Error(`MDLF wisdom/contradiction A/B failed checks: ${failed.join(", ")}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
