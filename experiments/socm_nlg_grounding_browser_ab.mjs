import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const reportPath = process.env.SOCM_AB_REPORT || "artifacts/socm-nlg/browser-ab.json";

const ROOT_URL = (base) => base.replace(/\/topological_intelligence_experiment\.html$/, "").replace(/\/+$/, "") + "/";
const LAB_URL = (base) => base.replace(/\/+$/, "").endsWith(".html") ? base : `${base.replace(/\/+$/, "")}/topological_intelligence_experiment.html`;

async function probeBuild(browser, label, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(ROOT_URL(url), { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus.graph?.nodes?.size > 5000), { timeout: 60000 });
  await page.waitForTimeout(800);

  const engineProbe = await page.evaluate(async () => {
    const o = window.Octopus;
    const socmMounted = Boolean(o.socm && typeof o.socm.verifyGaussianSOCMExact === "function");
    const exact = socmMounted ? o.socm.verifyGaussianSOCMExact() : null;
    const ab = socmMounted ? o.socm.evaluateControlVarianceGap() : null;
    const veto = socmMounted ? o.socm.quarantineFlare({ trials: 500 }) : null;
    const sp = socmMounted ? o.socm.benchmarkStepSpeed({ iterations: 50000 }) : null;

    const queries = [
      "Does dark matter emit X-rays?",
      "What does obsidian anemometer record?"
    ];
    const replies = [];
    for (const q of queries) {
      let reply = "";
      if (typeof o.handleUser === "function") {
        const res = await o.handleUser(q);
        reply = typeof res === "string" ? res : (res?.reply || res?.text || "");
      }
      replies.push({ query: q, reply });
    }
    return { socmMounted, exact, ab, veto, sp, replies };
  });

  await page.goto(LAB_URL(url), { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(400);

  let card122 = null;
  const hasCard122 = (await page.locator("#btnSocmExact").count()) > 0;
  if (hasCard122) {
    await page.click("#btnSocmExact");
    const exactBadge = (await page.textContent("#socmBadge"))?.trim() || "";
    await page.click("#btnSocmAB");
    const abBadge = (await page.textContent("#socmBadge"))?.trim() || "";
    await page.click("#btnSocmCtrlGap");
    const ctrlBadge = (await page.textContent("#socmBadge"))?.trim() || "";
    await page.click("#btnSocmVeto");
    const vetoBadge = (await page.textContent("#socmBadge"))?.trim() || "";
    await page.click("#btnSocmSpeed");
    const speedBadge = (await page.textContent("#socmBadge"))?.trim() || "";
    const outputText = (await page.textContent("#socmOutput"))?.trim() || "";
    card122 = { exactBadge, abBadge, ctrlBadge, vetoBadge, speedBadge, outputText };
  }

  await context.close();
  return { label, pageErrors, hasCard122, engineProbe, card122 };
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

    const candLeakCount = candidate.engineProbe.replies.filter((r) =>
      /\b(?:semantic prototype|synonymous octet|sham|pretender|charlatan)\b/i.test(r.reply)
    ).length;

    const checks = {
      candidateNoPageErrors: candidate.pageErrors.length === 0,
      candidateSocmMounted: candidate.engineProbe.socmMounted,
      candidateSocmCapture2Ok: (candidate.engineProbe.ab?.socmCapture2 || 0) >= 85.0,
      candidateSocmVeto500: candidate.engineProbe.veto?.vetoes === 500,
      candidateSocmUnder35Us: (candidate.engineProbe.sp?.meanUs || 999) < 35.0,
      candidateCard122Interactive:
        Boolean(candidate.card122) &&
        candidate.card122.exactBadge.includes("SOCM EXACT:") &&
        candidate.card122.abBadge.includes("SOCM A/B:") &&
        candidate.card122.ctrlBadge.includes("CTRL CV:") &&
        candidate.card122.vetoBadge.includes("500/500 FLARES") &&
        candidate.card122.speedBadge.includes("SOCM SPEED:"),
      candidateOpenQueriesClean: candLeakCount === 0,
    };

    const summary = { baseline, candidate, candLeakCount, checks };
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(summary, null, 2));
    console.log(JSON.stringify({ checks, candLeakCount, candidateReplies: candidate.engineProbe.replies, card122: candidate.card122 }, null, 2));

    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    if (failed.length > 0) {
      throw new Error(`SOCM / NLG browser A/B failed checks: ${failed.join(", ")}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
