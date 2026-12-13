import { chromium } from "playwright";
import fs from "node:fs";

const targetUrl = process.env.PROFILE_URL || "http://127.0.0.1:3000";
const postPromptObservationMs = Math.max(1000, Math.min(60000, Number(process.env.PROFILE_POST_PROMPT_OBSERVE_MS || 15000) || 15000));
const fallbackExec = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
const executablePath = fs.existsSync(chromium.executablePath())
  ? chromium.executablePath()
  : (fs.existsSync(fallbackExec) ? fallbackExec : undefined);

const browser = await chromium.launch({
  headless: true,
  executablePath,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", err => pageErrors.push(err.message));

  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted), null, { timeout: 120000 });

  // Wait 6 seconds to observe natural cognitive feed & cycles
  await page.waitForTimeout(6000);

  const metrics = await page.evaluate(async (postPromptObservationMs) => {
    const o = window.Octopus;
    const feedNodes = Array.from(document.querySelectorAll("#cognitiveFeed > div, #terminal-log .t-msg"));
    const feedSample = feedNodes.slice(-20).map(n => (n.textContent || "").replace(/\s+/g, " ").trim());

    // 1. Check AntiHallucination accuracy on valid negated physical axioms vs true paradoxes vs later-added graph nodes
    o.graph.add("superconducting coherence minimizes ohmic dissipation", 0.92);
    const lateNodeAssertion = "Superconducting coherence minimizes ohmic dissipation";
    const validNegations = [
      "Entropy never decreases spontaneously in an isolated thermodynamic system",
      "Thermal expansion does not increase material density",
      "Avoidable suffering does not promote flourishing",
      "Consequences never precede their physical causes"
    ];
    const invalidClaims = [
      "Heat causes material density to increase",
      "Consequences cause antecedent events",
      "Suffering creates flourishing for sentient beings"
    ];

    const antiNegResults = validNegations.map(s => {
      const r = o.antiHallucinationEngine.evaluateProposition(s);
      return { s, state: r.state, quarantined: r.quarantined, pos: r.posEvidence, neg: r.negEvidence };
    });
    const antiInvResults = invalidClaims.map(s => {
      const r = o.antiHallucinationEngine.evaluateProposition(s);
      return { s, state: r.state, quarantined: r.quarantined, pos: r.posEvidence, neg: r.negEvidence };
    });
    const lateEval = o.antiHallucinationEngine.evaluateProposition(lateNodeAssertion);

    // 2. Check contradiction flywheel + cognition entropy/wisdom over 12 cycles with contradictory evidence bursts
    const entropyTrace = [];
    const tsWisdomTrace = [];
    const flywheelWisdomTrace = [];

    const contradictions = [
      [{ statement: "Diffusion smooths local gradients", context: "Near Equilibrium", confidence: 0.88 }, { statement: "Diffusion amplifies instability", context: "Cross-Gradient Active", confidence: 0.82 }, "Thermodynamics"],
      [{ statement: "Negative feedback stabilizes control", context: "Nominal Delay", confidence: 0.90 }, { statement: "Negative feedback induces oscillation", context: "High Phase-Lag Loop", confidence: 0.84 }, "Control"],
      [{ statement: "Pruning reduces model variance", context: "Over-parameterized Regime", confidence: 0.87 }, { statement: "Pruning loses rare boundary modes", context: "Imbalanced Tail Regime", confidence: 0.86 }, "Generalization"],
      [{ statement: "High temperature widens exploration", context: "Annealed Search", confidence: 0.85 }, { statement: "High temperature destroys precision", context: "Terminal Convergence", confidence: 0.89 }, "Optimization"],
      // Re-submitted with shifted evidence confidence
      [{ statement: "Diffusion smooths local gradients", context: "Near Equilibrium", confidence: 0.95 }, { statement: "Diffusion amplifies instability", context: "Cross-Gradient Active", confidence: 0.65 }, "Thermodynamics"]
    ];

    for (let c = 0; c < contradictions.length; c++) {
      const [th, an, dom] = contradictions[c];
      const dia = o.dialecticFlywheel.synthesizeContradiction(th, an, dom);
      o.thoughtSelector.recordInquiryOutcome(
        { seed: `${dom}: ${th.statement}`, type: "DIALECTIC_SYNTHESIS" },
        { verificationStatus: "TENSION_RESOLVED", evidenceGainActual: 0.82, dialecticTriads: [{ thesis: th.statement, antithesis: an.statement, synthesis: dia.metaAxiom }] }
      );
      o.cognition.metaReasoning();
      o.flywheelEngine.stepCycle({ theoremsProven: c + 1, functorFidelity: 0.95 });
      entropyTrace.push(o.entropy);
      tsWisdomTrace.push(o.thoughtSelector.wisdomScore);
      flywheelWisdomTrace.push(o.dialecticFlywheel.wisdomScore);
    }

    // 3. Open query NLG check
    const openReplies = [];
    for (const q of [
      "Is consciousness emergent?",
      "Does dark matter emit X-rays?",
      "What does Phase 756 SOCM optimize?"
    ]) {
      openReplies.push({ q, reply: String(await o.handleUser(q) || "") });
    }

    // Observe autonomous scheduling after the user prompts so the action shadow has a chance to collect real samples.
    await new Promise(resolve => setTimeout(resolve, postPromptObservationMs));

    // 4. Click Card 122 controls
    const c122 = {};
    document.getElementById("btnSocmExact")?.click();
    c122.exact = document.getElementById("socmBadge")?.textContent;
    document.getElementById("btnSocmAB")?.click();
    c122.ab = document.getElementById("socmBadge")?.textContent;
    document.getElementById("btnSocmCtrlGap")?.click();
    c122.ctrl = document.getElementById("socmBadge")?.textContent;
    document.getElementById("btnSocmVeto")?.click();
    c122.veto = document.getElementById("socmBadge")?.textContent;
    document.getElementById("btnSocmSpeed")?.click();
    c122.speed = document.getElementById("socmBadge")?.textContent;

    return {
      actionOutcomeObservationWindowMs: postPromptObservationMs,
      actionOutcomeShadow: o.actionStream?.getActionOutcomeShadowSnapshot?.() || null,
      recentActionOutcomes: (o.actionStream?.actionHistory || []).slice(-12).map(item => ({
        tool: item.tool,
        success: item.success,
        executionDisposition: item.executionDisposition || null,
        invocationReturned: item.invocationReturned ?? null,
        returnClassificationDisagreement: item.returnClassificationDisagreement ?? null
      })),
      graphSize: o.graph.nodes.size,
      socmMounted: Boolean(o.socm),
      mdlfMounted: Boolean(o.mdlf),
      antiNegFalsePositives: antiNegResults.filter(x => x.quarantined).length,
      antiNegResults,
      antiInvDetectionRate: antiInvResults.filter(x => x.quarantined).length / antiInvResults.length,
      lateNodePosEvidence: lateEval.posEvidence,
      entropyTrace,
      tsWisdomTrace,
      flywheelWisdomTrace,
      wisdomSynchronized: o.thoughtSelector.wisdomScore === o.dialecticFlywheel.wisdomScore,
      openReplies,
      c122,
      feedSampleCount: feedSample.length,
      feedSample: feedSample.slice(0, 8)
    };
  }, postPromptObservationMs);

  console.log(JSON.stringify({ pageErrors, metrics }, null, 2));
} finally {
  await browser.close();
}
