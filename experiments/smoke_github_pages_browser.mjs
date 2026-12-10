#!/usr/bin/env node
/**
 * Live GitHub Pages browser smoke test.
 *
 * Run with: npm run smoke:pages
 * Optional: PAGES_URL=https://example.github.io/repo/ npm run smoke:pages
 */

import { chromium } from "playwright";

const target = (process.env.PAGES_URL || process.argv[2] || "https://dorson.github.io/Logic-Octopus/").replace(/\/?$/, "/");
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
});

const pageErrors = [];
const failedAppRequests = [];
const badAppResponses = [];
const warnings = [];

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "allow"
  });
  const page = await context.newPage();

  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      const value = message.text();
      if (!/WebSocket|PeerJS|ERR_CONNECTION_REFUSED/i.test(value)) {
        pageErrors.push(value);
      }
    } else if (message.type() === "warning") {
      warnings.push(message.text());
    }
  });
  page.on("requestfailed", (request) => {
    if (request.url().startsWith(target)) {
      failedAppRequests.push(`${request.method()} ${request.url()} :: ${request.failure()?.errorText || "failed"}`);
    } else if (/peerjs/i.test(request.url())) {
      warnings.push(`Optional PeerJS request failed: ${request.url()}`);
    }
  });
  page.on("response", (response) => {
    const request = response.request();
    if (
      response.url().startsWith(target) &&
      ["document", "script", "stylesheet", "manifest", "fetch", "xhr"].includes(request.resourceType()) &&
      response.status() >= 400
    ) {
      badAppResponses.push(`${response.status()} ${response.url()}`);
    }
  });

  console.log(`[Pages smoke] Opening ${target}`);
  const navigation = await page.goto(target, { waitUntil: "domcontentloaded", timeout: 60000 });
  if (!navigation || navigation.status() >= 400) {
    throw new Error(`GitHub Pages returned HTTP ${navigation?.status() ?? "no response"}.`);
  }

  await page.waitForFunction(
    () => Boolean(
      window.Octopus &&
      window.Octopus.thoughtChain &&
      window.Octopus.cognition &&
      typeof window.Octopus.handleUser === "function"
    ),
    null,
    { timeout: 90000 }
  );

  // Wait for AgentCore's asynchronous boot sequence to settle.
  await page.evaluate(async () => {
    const agent = window.Octopus;
    if (agent?.bootPromise) {
      await Promise.race([
        agent.bootPromise,
        new Promise((resolve) => setTimeout(resolve, 30000))
      ]);
    }
  });

  const diagnostics = await page.evaluate(async () => {
    const base = document.baseURI;
    let semanticManifest = null;
    let semanticManifestPath = null;
    for (const relativePath of [
      "public/semantic_data/manifest.json",
      "semantic_data/manifest.json"
    ]) {
      try {
        const response = await fetch(new URL(relativePath, base));
        if (response.ok) {
          const candidate = await response.json();
          if (Array.isArray(candidate.files)) {
            semanticManifest = candidate;
            semanticManifestPath = relativePath;
            break;
          }
        }
      } catch (_) {}
    }

    const registrations = "serviceWorker" in navigator
      ? await navigator.serviceWorker.getRegistrations()
      : [];
    const cachesList = "caches" in window ? await caches.keys() : [];
    return {
      title: document.title,
      appBooted: Boolean(window.Octopus),
      generation: window.Octopus?.generation ?? null,
      handleUserAvailable: typeof window.Octopus?.handleUser === "function",
      jsZipAvailable: typeof window.JSZip === "function",
      serviceWorkerControlled: Boolean(navigator.serviceWorker?.controller),
      serviceWorkerScopes: registrations.map((registration) => registration.scope),
      logicOctopusCaches: cachesList.filter((key) => key.startsWith("logic-octopus-")),
      semanticManifestPath,
      semanticDictionaryCount: semanticManifest?.files?.length ?? 0,
      dialogueInputPresent: Boolean(document.querySelector("#user-input")),
      sendButtonPresent: Boolean(document.querySelector("#btn-send"))
    };
  });

  const checks = [
    ["AgentCore booted", diagnostics.appBooted],
    ["Dialogue handler available", diagnostics.handleUserAvailable],
    ["Local JSZip loaded", diagnostics.jsZipAvailable],
    ["Service worker controls the app", diagnostics.serviceWorkerControlled],
    ["Logic Octopus offline cache exists", diagnostics.logicOctopusCaches.length > 0],
    ["Semantic dictionary manifest loaded", diagnostics.semanticDictionaryCount > 0],
    ["Dialogue input rendered", diagnostics.dialogueInputPresent],
    ["Send button rendered", diagnostics.sendButtonPresent]
  ];

  console.log("\n[Pages smoke] Runtime diagnostics:");
  console.log(JSON.stringify(diagnostics, null, 2));
  for (const [label, passed] of checks) {
    console.log(`${passed ? "PASS" : "FAIL"}  ${label}`);
  }

  // Exercise the real UI path with one harmless greeting.
  if (diagnostics.appBooted && diagnostics.dialogueInputPresent && diagnostics.sendButtonPresent) {
    const before = await page.locator("#dialogue-log .msg").count();
    await page.locator("#user-input").fill("Hello. Please reply with a short operational status.");
    await page.locator("#btn-send").click();
    try {
      await page.waitForFunction(
        (initialCount) => document.querySelectorAll("#dialogue-log .msg").length > initialCount,
        before,
        { timeout: 20000 }
      );
      console.log("PASS  Dialogue submission produced a visible message");
    } catch (_) {
      checks.push(["Dialogue submission produced a visible message", false]);
      console.log("FAIL  Dialogue submission produced a visible message");
    }
  }

  // Verify a cold navigation can boot again from the service-worker cache.
  let offlineReloadPassed = false;
  if (diagnostics.serviceWorkerControlled && diagnostics.logicOctopusCaches.length > 0) {
    try {
      await context.setOffline(true);
      await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForFunction(
        () => Boolean(
          window.Octopus &&
          window.Octopus.thoughtChain &&
          window.Octopus.cognition &&
          typeof window.Octopus.handleUser === "function"
        ),
        null,
        { timeout: 90000 }
      );
      offlineReloadPassed = await page.evaluate(() =>
        Boolean(navigator.serviceWorker?.controller && window.Octopus)
      );
    } catch (error) {
      warnings.push(`Offline reload failed: ${error.message}`);
    } finally {
      await context.setOffline(false);
    }
  }
  checks.push(["Offline reload restores the cognitive application", offlineReloadPassed]);
  console.log(`${offlineReloadPassed ? "PASS" : "FAIL"}  Offline reload restores the cognitive application`);

  console.log("\n[Pages smoke] Browser errors:");
  for (const error of pageErrors) console.log(`- ${error}`);
  for (const error of failedAppRequests) console.log(`- ${error}`);
  for (const error of badAppResponses) console.log(`- ${error}`);
  for (const warning of warnings) console.log(`WARN  ${warning}`);

  if (pageErrors.length || failedAppRequests.length || badAppResponses.length || checks.some(([, passed]) => !passed)) {
    process.exitCode = 1;
  } else {
    console.log("\nAll GitHub Pages browser smoke checks passed.");
  }
} finally {
  await browser.close();
}
