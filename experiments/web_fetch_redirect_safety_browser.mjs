import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const baseUrl = (process.env.CANDIDATE_URL || "http://127.0.0.1:4174").replace(/\/$/, "");
const reportPath = process.env.WEB_FETCH_SECURITY_REPORT || "artifacts/web-fetch-security/browser-regression.json";
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
});
const pageErrors = [];

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });

  const registered = await page.evaluate(async () => {
    // Instrument the global fetch before importing the module under test.
    // The test records the actual options passed by WebTools, not a copied constant.
    const nativeFetch = globalThis.fetch.bind(globalThis);
    window.__webFetchCallLog = [];
    globalThis.fetch = (input, init) => {
      window.__webFetchCallLog.push({
        input: String(input),
        redirect: init?.redirect ?? null,
        credentials: init?.credentials ?? null,
        referrerPolicy: init?.referrerPolicy ?? null
      });
      return nativeFetch(input, init);
    };

    const { registerWebTools } = await import("/src/tools/WebTools.js");
    const handlers = new Map();
    const ledger = {
      // This test double models an upstream source already admitted by policy.
      // Route interception then deterministically models a hostile redirect.
      isAdmissibleSourceUrl: value => /^https?:\/\//i.test(String(value)),
      recordWebObservation: async () => ({ recorded: false })
    };
    const forge = {
      agent: { epistemicEvidenceLedger: ledger },
      _nat(name, handler) { handlers.set(name, handler); }
    };
    registerWebTools(forge);
    window.__invokeWebFetch = url => handlers.get("web_fetch")(url);
    return handlers.has("web_fetch");
  });
  assert.equal(registered, true, "web_fetch tool should register");

  // Both endpoints are same-origin on purpose. If redirect:error were removed,
  // Chromium would follow the 302 and hit the target; CORS cannot mask the result.
  const redirectStart = new URL("/__web_fetch_redirect_start", baseUrl).href;
  const redirectTarget = new URL("/__web_fetch_redirect_target", baseUrl).href;
  let redirectStartHits = 0;
  let redirectTargetHits = 0;

  await page.route(redirectStart, async route => {
    redirectStartHits++;
    await route.fulfill({
      status: 302,
      headers: { location: redirectTarget },
      body: "redirect fixture"
    });
  });
  await page.route(redirectTarget, async route => {
    redirectTargetHits++;
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Redirect target</title><h1>Redirect target reached</h1><p>This same-origin route must not be fetched after a redirect response.</p>"
    });
  });

  await page.evaluate(() => { window.__webFetchCallLog = []; });
  const redirectOutput = await page.evaluate(url => window.__invokeWebFetch(url), redirectStart);
  const redirectCalls = await page.evaluate(() => window.__webFetchCallLog.slice());
  const redirectOptions = redirectCalls[0] || null;

  const redirectBlocked = redirectStartHits === 1 && redirectTargetHits === 0;
  const redirectModeEnforced = redirectOptions?.redirect === "error";

  const cookieUrl = new URL("/__web_fetch_cookie_check", baseUrl).href;
  let cookieHeader = "";
  let referrerHeader = "";
  await context.addCookies([{
    name: "octopus_test_session",
    value: "must-not-leak",
    url: baseUrl + "/"
  }]);
  await page.route(cookieUrl, async route => {
    const headers = await route.request().allHeaders();
    cookieHeader = headers.cookie || "";
    referrerHeader = headers.referer || "";
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Direct fixture</title><h1>Direct fetch works</h1><p>This safe fixture confirms the non-redirect path remains functional and returns a useful source excerpt.</p>"
    });
  });

  await page.evaluate(() => { window.__webFetchCallLog = []; });
  const directOutput = await page.evaluate(url => window.__invokeWebFetch(url), cookieUrl);
  const directCalls = await page.evaluate(() => window.__webFetchCallLog.slice());
  const directOptions = directCalls[0] || null;

  const credentialsOmitted = directOptions?.credentials === "omit" && !cookieHeader.includes("octopus_test_session");
  const referrerOmitted = directOptions?.referrerPolicy === "no-referrer" && !referrerHeader;
  const directFetchStillWorks = directOutput.includes("Direct fetch works");

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Chromium integration test with real WebTools registration and actual global fetch interception installed before module import; same-origin redirect fixture avoids CORS false positives",
    redirect: {
      initialRequestCount: redirectStartHits,
      privateTargetRequestCount: redirectTargetHits,
      fetchCalls: redirectCalls,
      output: String(redirectOutput).slice(0, 500)
    },
    directFetch: {
      fetchCalls: directCalls,
      cookieHeaderPresent: Boolean(cookieHeader),
      referrerHeaderPresent: Boolean(referrerHeader),
      output: String(directOutput).slice(0, 500)
    },
    pageErrors,
    gates: {
      initialSourceRequestedOnce: redirectStartHits === 1,
      redirectedPrivateTargetNotRequested: redirectBlocked,
      redirectModeSetToError: redirectModeEnforced,
      sameOriginCredentialsOmitted: credentialsOmitted,
      referrerOmitted: referrerOmitted,
      directFetchRemainsFunctional: directFetchStillWorks,
      noBrowserPageErrors: pageErrors.length === 0
    }
  };
  report.promotionEligible = Object.values(report.gates).every(Boolean);
  await mkdir("artifacts/web-fetch-security", { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ gates: report.gates, redirectCalls, directCalls, redirectStartHits, redirectTargetHits, promotionEligible: report.promotionEligible, reportPath }, null, 2));

  await context.close();
  assert.equal(report.promotionEligible, true, "web-fetch isolation browser regression must satisfy every gate");
} finally {
  await browser.close();
}
