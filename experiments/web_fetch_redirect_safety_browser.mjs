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
    const { registerWebTools } = await import("/src/tools/WebTools.js");
    const handlers = new Map();
    const ledger = {
      // The test harness approves the initial fixture URL so it can exercise
      // the redirect policy independently of the ledger's localhost filter.
      isAdmissibleSourceUrl: value => /^https?:\/\//i.test(String(value)),
      recordWebObservation: async () => ({ recorded: false })
    };
    const forge = {
      agent: { epistemicEvidenceLedger: ledger },
      _nat(name, handler) { handlers.set(name, handler); }
    };
    registerWebTools(forge);
    window.__invokeWebFetch = url => handlers.get("web_fetch")(url);
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      window.__lastWebFetchInit = {
        redirect: init?.redirect ?? null,
        credentials: init?.credentials ?? null,
        referrerPolicy: init?.referrerPolicy ?? null
      };
      return nativeFetch(input, init);
    };
    return handlers.has("web_fetch");
  });
  assert.equal(registered, true, "web_fetch tool should register");

  const redirectStart = "https://redirect-source.example/start";
  const redirectTarget = new URL("/__web_fetch_redirect_target", baseUrl).href;
  let redirectStartHits = 0;
  let redirectTargetHits = 0;
  await page.route(redirectStart, async route => {
    redirectStartHits++;
    await route.fulfill({
      status: 302,
      headers: {
        location: redirectTarget,
        "access-control-allow-origin": "*"
      },
      body: "redirect fixture"
    });
  });
  await page.route(redirectTarget, async route => {
    redirectTargetHits++;
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Redirect target</title><h1>Redirect target reached</h1><p>This target must not be fetched after a public source redirects into the app origin.</p>"
    });
  });

  const redirectOutput = await page.evaluate(url => window.__invokeWebFetch(url), redirectStart);
  const redirectOptions = await page.evaluate(() => window.__lastWebFetchInit);

  // The target route is the same origin as the app and stands in for a private
  // service reachable by the browser. A validated public URL must not redirect to it.
  const redirectBlocked = redirectStartHits === 1 && redirectTargetHits === 0;
  const redirectModeEnforced = redirectOptions?.redirect === "error";
  assert.equal(redirectBlocked, true, "fetch must not contact a redirect target");
  assert.equal(redirectModeEnforced, true, "web_fetch must set redirect:error");

  // A direct same-origin request is deliberately used to verify that ambient
  // session cookies and referrer data are not inherited by the source fetch.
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

  const directOutput = await page.evaluate(url => window.__invokeWebFetch(url), cookieUrl);
  const directOptions = await page.evaluate(() => window.__lastWebFetchInit);
  const credentialsOmitted = directOptions?.credentials === "omit" && !cookieHeader.includes("octopus_test_session");
  const referrerOmitted = directOptions?.referrerPolicy === "no-referrer" && !referrerHeader;
  const directFetchStillWorks = directOutput.includes("Direct fetch works");

  assert.equal(credentialsOmitted, true, "same-origin session cookie must not be sent");
  assert.equal(referrerOmitted, true, "source server must not receive the page referrer");
  assert.equal(directFetchStillWorks, true, "direct non-redirect fetch must still succeed");
  assert.equal(pageErrors.length, 0, "browser page must not report uncaught errors");

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Chromium integration test; real WebTools registration and browser fetch; Playwright intercepts a public URL redirecting to the app origin",
    redirect: {
      initialRequestCount: redirectStartHits,
      privateTargetRequestCount: redirectTargetHits,
      redirectOptions: redirectOptions,
      output: redirectOutput.slice(0, 500)
    },
    directFetch: {
      fetchOptions: directOptions,
      cookieHeaderPresent: Boolean(cookieHeader),
      referrerHeaderPresent: Boolean(referrerHeader),
      output: directOutput.slice(0, 500)
    },
    pageErrors,
    gates: {
      initialPublicSourceRequestedOnce: redirectStartHits === 1,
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
  console.log(JSON.stringify({ gates: report.gates, promotionEligible: report.promotionEligible, reportPath }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
  await context.close();
} finally {
  await browser.close();
}
