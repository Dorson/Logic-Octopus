import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";

const baseUrl = (process.env.CANDIDATE_URL || "http://127.0.0.1:4174").replace(/\/$/, "");
const reportPath = process.env.WEB_FETCH_SECURITY_REPORT || "artifacts/web-fetch-security/browser-regression.json";
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
});
const pageErrors = [];
const upstreamCounts = { controlStart: 0, webFetchStart: 0 };

const upstreamServer = createServer((request, response) => {
  const requestUrl = new URL(request.url || "/", "http://" + (request.headers.host || "127.0.0.1"));
  const origin = baseUrl;
  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
      "Cache-Control": "no-store"
    });
    response.end();
    return;
  }
  if (requestUrl.pathname === "/control") {
    upstreamCounts.controlStart++;
    response.writeHead(302, {
      Location: new URL("/__web_fetch_control_target", baseUrl).href,
      "Access-Control-Allow-Origin": origin,
      "Cache-Control": "no-store"
    });
    response.end();
    return;
  }
  if (requestUrl.pathname === "/web-fetch") {
    upstreamCounts.webFetchStart++;
    response.writeHead(302, {
      Location: new URL("/__web_fetch_private_target", baseUrl).href,
      "Access-Control-Allow-Origin": origin,
      "Cache-Control": "no-store"
    });
    response.end();
    return;
  }
  response.writeHead(404, { "Access-Control-Allow-Origin": origin, "Cache-Control": "no-store" });
  response.end("not found");
});

await new Promise((resolve, reject) => {
  upstreamServer.once("error", reject);
  upstreamServer.listen(0, "127.0.0.1", resolve);
});
const upstreamAddress = upstreamServer.address();
const upstreamOrigin = "http://127.0.0.1:" + upstreamAddress.port;

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: "block"
  });
  const page = await context.newPage();
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });

  const registered = await page.evaluate(async () => {
    const { registerWebTools } = await import("/src/tools/WebTools.js");
    const handlers = new Map();
    const ledger = {
      // The fixture URL is admitted by this test double. HTTP redirects and all
      // resulting requests are handled by Chromium against real HTTP responses.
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

  let controlTargetHits = 0;
  let redirectTargetHits = 0;
  await page.route(new URL("/__web_fetch_control_target", baseUrl).href, async route => {
    controlTargetHits++;
    await route.fulfill({
      status: 200,
      contentType: "text/plain",
      headers: { "Access-Control-Allow-Origin": baseUrl },
      body: "default redirect followed"
    });
  });
  await page.route(new URL("/__web_fetch_private_target", baseUrl).href, async route => {
    redirectTargetHits++;
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      headers: { "Access-Control-Allow-Origin": baseUrl },
      body: "<!doctype html><title>Private redirect target</title><h1>Private redirect target reached</h1><p>This same-origin endpoint must not be fetched after an admitted source redirects to it.</p>"
    });
  });

  // Positive control: an actual HTTP 302 from a separate local HTTP server,
  // with CORS explicitly enabled, must be followed by Chromium's normal fetch.
  const controlOutput = await page.evaluate(async url => {
    try {
      const response = await fetch(url, { redirect: "follow" });
      return { status: response.status, responseUrl: response.url, body: await response.text() };
    } catch (error) {
      return { error: error?.message || String(error) };
    }
  }, upstreamOrigin + "/control");

  // The actual web_fetch path must reject the same real HTTP 302 before the
  // redirect target on the app origin receives a request.
  const redirectOutput = await page.evaluate(url => window.__invokeWebFetch(url), upstreamOrigin + "/web-fetch");

  // Same-origin cookie and referrer checks use the real browser request headers.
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
      headers: { "Access-Control-Allow-Origin": baseUrl },
      body: "<!doctype html><title>Direct fixture</title><h1>Direct fetch works</h1><p>This safe fixture confirms the non-redirect path remains functional and returns a useful source excerpt.</p>"
    });
  });
  const directOutput = await page.evaluate(url => window.__invokeWebFetch(url), cookieUrl);

  const gates = {
    defaultFetchPositiveControlFollowsRedirect: upstreamCounts.controlStart === 1 &&
      controlTargetHits === 1 &&
      controlOutput?.status === 200 &&
      controlOutput?.body?.includes("default redirect followed"),
    webFetchRequestsInitialSourceOnce: upstreamCounts.webFetchStart === 1,
    webFetchDoesNotContactRedirectTarget: redirectTargetHits === 0,
    sameOriginSessionCookieOmitted: !cookieHeader.includes("octopus_test_session"),
    referrerHeaderOmitted: !referrerHeader,
    directFetchRemainsFunctional: directOutput.includes("Direct fetch works"),
    rejectedRedirectIsReported: /Fetch Error:/i.test(redirectOutput),
    noBrowserPageErrors: pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Chromium integration test using a real Node HTTP server to return CORS-approved 302 responses; a default-fetch control must reach the app-origin target while web_fetch must reject before target contact.",
    upstreamOrigin,
    upstreamCounts,
    control: {
      targetRequestCount: controlTargetHits,
      output: controlOutput
    },
    redirect: {
      targetRequestCount: redirectTargetHits,
      output: String(redirectOutput).slice(0, 500)
    },
    directFetch: {
      sessionCookieHeaderPresent: Boolean(cookieHeader),
      referrerHeaderPresent: Boolean(referrerHeader),
      output: String(directOutput).slice(0, 500)
    },
    pageErrors,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };
  await mkdir("artifacts/web-fetch-security", { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ gates, upstreamCounts, controlTargetHits, redirectTargetHits, controlOutput, redirectOutput: String(redirectOutput).slice(0, 300), directOutput: String(directOutput).slice(0, 300), promotionEligible: report.promotionEligible, reportPath }, null, 2));

  await context.close();
  assert.equal(report.promotionEligible, true, "web-fetch isolation browser regression must satisfy every gate");
} finally {
  await new Promise(resolve => upstreamServer.close(resolve));
  await browser.close();
}
