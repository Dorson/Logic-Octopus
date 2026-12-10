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
const observedRequests = [];

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: "block"
  });
  const page = await context.newPage();
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("request", request => {
    if (request.url().includes("__web_fetch_")) {
      observedRequests.push({
        url: request.url(),
        method: request.method(),
        resourceType: request.resourceType()
      });
    }
  });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });

  const registered = await page.evaluate(async () => {
    const { registerWebTools } = await import("/src/tools/WebTools.js");
    const handlers = new Map();
    const ledger = {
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

  // This control uses the browser's explicit standard redirect:follow behavior.
  // It must reach the second same-origin route to validate the fixture itself.
  const controlStart = new URL("/__web_fetch_control_start", baseUrl).href;
  const controlTarget = new URL("/__web_fetch_control_target", baseUrl).href;
  let controlStartHits = 0;
  let controlTargetHits = 0;
  await page.route(controlStart, async route => {
    controlStartHits++;
    await route.fulfill({
      status: 302,
      headers: { Location: controlTarget }
    });
  });
  await page.route(controlTarget, async route => {
    controlTargetHits++;
    await route.fulfill({
      status: 200,
      contentType: "text/plain",
      body: "default redirect followed"
    });
  });
  const controlOutput = await page.evaluate(async url => {
    try {
      const response = await fetch(url, { redirect: "follow" });
      return {
        status: response.status,
        responseUrl: response.url,
        body: await response.text()
      };
    } catch (error) {
      return { error: error?.message || String(error) };
    }
  }, controlStart);

  // The actual web_fetch path must reject a redirect before contacting its target.
  const redirectStart = new URL("/__web_fetch_redirect_start", baseUrl).href;
  const redirectTarget = new URL("/__web_fetch_redirect_target", baseUrl).href;
  let redirectStartHits = 0;
  let redirectTargetHits = 0;
  await page.route(redirectStart, async route => {
    redirectStartHits++;
    await route.fulfill({
      status: 302,
      headers: { Location: redirectTarget }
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
  const redirectOutput = await page.evaluate(url => window.__invokeWebFetch(url), redirectStart);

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

  const gates = {
    defaultFetchPositiveControlFollowsRedirect: controlStartHits === 1 &&
      controlTargetHits === 1 &&
      controlOutput?.status === 200 &&
      controlOutput?.body?.includes("default redirect followed"),
    webFetchRequestsInitialSourceOnce: redirectStartHits === 1,
    webFetchDoesNotContactRedirectTarget: redirectTargetHits === 0,
    sameOriginSessionCookieOmitted: !cookieHeader.includes("octopus_test_session"),
    referrerHeaderOmitted: !referrerHeader,
    directFetchRemainsFunctional: directOutput.includes("Direct fetch works"),
    rejectedRedirectIsReported: /Fetch Error:/i.test(redirectOutput),
    noBrowserPageErrors: pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Chromium integration test with real WebTools registration and real same-origin route interception. Explicit redirect:follow positive control demonstrates that the test harness can follow redirects; web_fetch must reject before target contact.",
    control: {
      startUrl: controlStart,
      targetUrl: controlTarget,
      initialRequestCount: controlStartHits,
      targetRequestCount: controlTargetHits,
      output: controlOutput
    },
    redirect: {
      startUrl: redirectStart,
      targetUrl: redirectTarget,
      initialRequestCount: redirectStartHits,
      targetRequestCount: redirectTargetHits,
      output: String(redirectOutput).slice(0, 500)
    },
    directFetch: {
      sessionCookieHeaderPresent: Boolean(cookieHeader),
      referrerHeaderPresent: Boolean(referrerHeader),
      output: String(directOutput).slice(0, 500)
    },
    observedRequests,
    pageErrors,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };
  await mkdir("artifacts/web-fetch-security", { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ gates, control: report.control, redirect: report.redirect, directFetch: report.directFetch, observedRequests, promotionEligible: report.promotionEligible, reportPath }, null, 2));

  await context.close();
  assert.equal(report.promotionEligible, true, "web-fetch isolation browser regression must satisfy every gate");
} finally {
  await browser.close();
}
