import { chromium } from "playwright";
import { createServer } from "vite";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const reportPath = process.env.WEB_FETCH_SECURITY_REPORT || "artifacts/web-fetch-security/browser-regression.json";
const pageErrors = [];
const counters = {
  controlStart: 0,
  controlTarget: 0,
  webFetchStart: 0,
  webFetchTarget: 0
};
let cookieHeader = "";
let referrerHeader = "";

const fixturePlugin = {
  name: "logic-octopus-web-fetch-security-fixtures",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const pathname = new URL(request.url || "/", "http://localhost").pathname;
      response.setHeader("Cache-Control", "no-store");

      if (request.method !== "GET") {
        next();
        return;
      }

      if (pathname === "/__web_fetch_control_start") {
        counters.controlStart++;
        response.statusCode = 302;
        response.setHeader("Location", "/__web_fetch_control_target");
        response.end();
        return;
      }
      if (pathname === "/__web_fetch_control_target") {
        counters.controlTarget++;
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
        response.end("default redirect followed");
        return;
      }
      if (pathname === "/__web_fetch_redirect_start") {
        counters.webFetchStart++;
        response.statusCode = 302;
        response.setHeader("Location", "/__web_fetch_private_target");
        response.end();
        return;
      }
      if (pathname === "/__web_fetch_private_target") {
        counters.webFetchTarget++;
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.end("<!doctype html><title>Private redirect target</title><h1>Private redirect target reached</h1><p>This same-origin endpoint must not be fetched after an admitted source redirects to it.</p>");
        return;
      }
      if (pathname === "/__web_fetch_cookie_check") {
        cookieHeader = request.headers.cookie || "";
        referrerHeader = request.headers.referer || "";
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.end("<!doctype html><title>Direct fixture</title><h1>Direct fetch works</h1><p>This safe fixture confirms the non-redirect path remains functional and returns a useful source excerpt.</p>");
        return;
      }

      next();
    });
  }
};

const vite = await createServer({
  server: {
    host: "127.0.0.1",
    port: 0,
    strictPort: false,
    hmr: false
  },
  plugins: [fixturePlugin]
});
await vite.listen();
const address = vite.httpServer.address();
if (!address || typeof address === "string") {
  await vite.close();
  throw new Error("Could not determine the isolated Vite test server address.");
}
const baseUrl = "http://127.0.0.1:" + address.port;

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
});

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
      // The local fixture is admitted by this test double. The HTTP responses,
      // redirects, cookies and referrer headers are exercised by real Chromium.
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

  const controlOutput = await page.evaluate(async url => {
    const response = await fetch(url);
    return {
      status: response.status,
      responseUrl: response.url,
      body: await response.text()
    };
  }, baseUrl + "/__web_fetch_control_start");

  const redirectOutput = await page.evaluate(
    url => window.__invokeWebFetch(url),
    baseUrl + "/__web_fetch_redirect_start"
  );

  await context.addCookies([{
    name: "octopus_test_session",
    value: "must-not-leak",
    url: baseUrl + "/"
  }]);
  const directOutput = await page.evaluate(
    url => window.__invokeWebFetch(url),
    baseUrl + "/__web_fetch_cookie_check"
  );

  const gates = {
    defaultFetchPositiveControlFollowsRedirect: counters.controlStart === 1 &&
      counters.controlTarget === 1 &&
      controlOutput.status === 200 &&
      controlOutput.responseUrl === baseUrl + "/__web_fetch_control_target" &&
      controlOutput.body.includes("default redirect followed"),
    webFetchRequestsInitialSourceOnce: counters.webFetchStart === 1,
    webFetchDoesNotContactRedirectTarget: counters.webFetchTarget === 0,
    sameOriginSessionCookieOmitted: !cookieHeader.includes("octopus_test_session"),
    referrerHeaderOmitted: !referrerHeader,
    directFetchRemainsFunctional: directOutput.includes("Direct fetch works"),
    rejectedRedirectIsReported: /Fetch Error:/i.test(redirectOutput),
    noBrowserPageErrors: pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Chromium integration test against an isolated Vite instance with real same-origin HTTP middleware endpoints. A default browser fetch must follow a 302; the production web_fetch handler must reject the same redirect before target contact.",
    baseUrl,
    counters,
    controlOutput,
    redirectOutput: String(redirectOutput).slice(0, 500),
    directOutput: String(directOutput).slice(0, 500),
    cookieHeaderPresent: Boolean(cookieHeader),
    referrerHeaderPresent: Boolean(referrerHeader),
    pageErrors,
    gates,
    promotionEligible: Object.values(gates).every(Boolean)
  };
  await mkdir("artifacts/web-fetch-security", { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ gates, counters, controlOutput, redirectOutput: String(redirectOutput).slice(0, 300), directOutput: String(directOutput).slice(0, 300), cookieHeaderPresent: Boolean(cookieHeader), referrerHeaderPresent: Boolean(referrerHeader), promotionEligible: report.promotionEligible, reportPath }, null, 2));

  await context.close();
  assert.equal(report.promotionEligible, true, "web-fetch isolation browser regression must satisfy every gate");
} finally {
  await browser.close();
  await vite.close();
}
