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
const appResourceResponses = [];
const externalScriptFailures = [];
const warnings = [];

async function waitForBootedAgent(page, label, timeout = 90000) {
  try {
    await page.waitForFunction(
      () => Boolean(
        window.Octopus &&
        window.Octopus._booted === true &&
        typeof window.Octopus.handleUser === "function"
      ),
      null,
      { timeout }
    );
  } catch (error) {
    let snapshot = {};
    try {
      snapshot = await page.evaluate(() => {
        const agent = window.Octopus;
        return {
          readyState: document.readyState,
          url: location.href,
          title: document.title,
          uiStatusText: document.getElementById("ui-sys-text")?.textContent?.trim() || null,
          agentAvailable: Boolean(agent),
          booted: agent?._booted ?? null,
          generation: agent?.generation ?? null,
          handleUserAvailable: typeof agent?.handleUser === "function",
          thoughtChainAvailable: Boolean(agent?.thoughtChain),
          cognitionAvailable: Boolean(agent?.cognition),
          terminalTail: Array.from(document.querySelectorAll("#terminal-log .t-msg"))
            .slice(-8)
            .map((element) => (element.textContent || "").trim().slice(0, 240)),
          scriptSources: Array.from(document.scripts)
            .map((script) => script.src)
            .filter(Boolean)
            .slice(-12),
          appResourceTiming: performance.getEntriesByType("resource")
            .filter((entry) => entry.name.startsWith(location.origin + location.pathname.split("/").slice(0, -1).join("/") + "/"))
            .slice(-50)
            .map((entry) => ({
              url: entry.name,
              initiatorType: entry.initiatorType,
              durationMs: Math.round(entry.duration),
              transferSize: entry.transferSize || 0,
              decodedBodySize: entry.decodedBodySize || 0,
            }))
        };
      });
    } catch (snapshotError) {
      snapshot = { snapshotError: snapshotError.message };
    }
    console.error(`[Pages smoke] ${label} readiness snapshot: ${JSON.stringify(snapshot)}`);
    console.error("[Pages smoke] Boot-time browser signals: " + JSON.stringify({
      pageErrors: pageErrors.slice(-30),
      failedAppRequests: failedAppRequests.slice(-30),
      badAppResponses: badAppResponses.slice(-30),
      appResourceResponses: appResourceResponses.slice(-50),
      externalScriptFailures: externalScriptFailures.slice(-20),
      warnings: warnings.slice(-20),
    }));
    throw error;
  }
}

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
      // Chromium emits a generic console error for failed resources. The
      // requestfailed/response handlers below retain the exact URL and HTTP
      // status, so do not double-count that generic console string as a JS error.
      if (
        !/^Failed to load resource:/i.test(value) &&
        !/WebSocket|PeerJS|ERR_CONNECTION_REFUSED/i.test(value)
      ) {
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
    } else if (["script", "stylesheet", "document"].includes(request.resourceType())) {
      externalScriptFailures.push(`${request.method()} ${request.url()} :: ${request.failure()?.errorText || "failed"}`);
    }
  });
  page.on("response", (response) => {
    const request = response.request();
    if (
      response.url().startsWith(target) &&
      ["document", "script", "stylesheet", "manifest", "fetch", "xhr"].includes(request.resourceType())
    ) {
      appResourceResponses.push({
        status: response.status(),
        type: request.resourceType(),
        url: response.url(),
      });
      if (response.status() >= 400) {
        badAppResponses.push(`${response.status()} ${response.url()}`);
      }
    }
  });

  console.log(`[Pages smoke] Opening ${target}`);
  const navigation = await page.goto(target, { waitUntil: "domcontentloaded", timeout: 60000 });
  if (!navigation || navigation.status() >= 400) {
    throw new Error(`GitHub Pages returned HTTP ${navigation?.status() ?? "no response"}.`);
  }

  await waitForBootedAgent(page, "Initial load");

  // Readiness requires a completed AgentCore boot, not merely a constructed object.
  const bootPromiseState = await page.evaluate(async () => {
    const agent = window.Octopus;
    if (!agent?.bootPromise || typeof agent.bootPromise.then !== "function") return "not-exposed";
    return await Promise.race([
      agent.bootPromise.then(() => "settled").catch(() => "rejected"),
      new Promise((resolve) => setTimeout(() => resolve("timed-out"), 30000))
    ]);
  });

  const diagnostics = await page.evaluate(async (bootState) => {
    const agent = window.Octopus;
    const semanticLoader = agent?.semanticDataLoader;
    const semanticLoadedState = semanticLoader?.getLoadedState?.() || {};
    // The deployed site may lag a PR's new telemetry fields. Keep that legacy
    // case explicit; PR candidate previews must prove manifest provenance.
    const semanticManifestProvenanceAvailable = Boolean(
      semanticLoader &&
      Object.prototype.hasOwnProperty.call(semanticLoader, "manifestFetchAttempts") &&
      Object.prototype.hasOwnProperty.call(semanticLoader, "resolvedManifestUrl")
    );
    const semanticManifestLoaded = semanticManifestProvenanceAvailable && Boolean(
      semanticLoader.resolvedManifestUrl &&
      semanticLoader.manifestFallbackUsed !== true &&
      Number(semanticLoader.manifestFileCount || 0) > 0
    );
    const semanticManifestPath = semanticManifestProvenanceAvailable
      ? (semanticLoader.resolvedManifestUrl
          ? new URL(semanticLoader.resolvedManifestUrl, document.baseURI).pathname
          : null)
      : (semanticLoader?.resolvedBaseUrl
          ? new URL(semanticLoader.resolvedBaseUrl, document.baseURI).pathname
          : null);
    const semanticDictionaryCount = semanticManifestProvenanceAvailable
      ? Number(semanticLoader.manifestFileCount || 0)
      : null;
    const semanticLoadedDictionaryCount = Object.keys(semanticLoadedState).length;
    const semanticManifestAttempts = Array.isArray(semanticLoader?.manifestFetchAttempts)
      ? semanticLoader.manifestFetchAttempts
      : [];
    const semanticManifestStatus = semanticManifestProvenanceAvailable
      ? (semanticManifestLoaded ? "LOADED" : "FALLBACK_OR_UNRESOLVED")
      : "LEGACY_UNINSTRUMENTED";

    const registrations = "serviceWorker" in navigator
      ? await navigator.serviceWorker.getRegistrations()
      : [];
    const cachesList = "caches" in window ? await caches.keys() : [];
    const logicOctopusCacheEntries = {};
    const logicOctopusAppShellCacheChecks = {};
    for (const cacheName of cachesList.filter((key) => key.startsWith("logic-octopus-"))) {
      try {
        const cache = await caches.open(cacheName);
        const keys = await cache.keys();
        logicOctopusCacheEntries[cacheName] = keys.map((request) => request.url);
        for (const key of keys.filter((request) => /\/assets\/(?:index|main)-[^/]+\.(?:js|css)$/.test(new URL(request.url).pathname))) {
          const response = await cache.match(key);
          logicOctopusAppShellCacheChecks[key.url] = response ? {
            matched: true,
            status: response.status,
            type: response.type,
            contentType: response.headers.get("content-type"),
            vary: response.headers.get("vary"),
            cacheControl: response.headers.get("cache-control"),
            contentLength: response.headers.get("content-length"),
          } : { matched: false };
        }
      } catch (error) {
        logicOctopusCacheEntries[cacheName] = { error: error.message };
      }
    }
    return {
      title: document.title,
      agentAvailable: Boolean(window.Octopus),
      appBooted: Boolean(window.Octopus?._booted),
      generation: window.Octopus?.generation ?? null,
      bootPromiseState: bootState,
      handleUserAvailable: typeof window.Octopus?.handleUser === "function",
      thoughtChainAvailable: Boolean(window.Octopus?.thoughtChain),
      cognitionAvailable: Boolean(window.Octopus?.cognition),
      jsZipAvailable: typeof window.JSZip === "function",
      serviceWorkerControlled: Boolean(navigator.serviceWorker?.controller),
      serviceWorkerScopes: registrations.map((registration) => registration.scope),
      logicOctopusCaches: cachesList.filter((key) => key.startsWith("logic-octopus-")),
      logicOctopusCacheEntries,
      logicOctopusAppShellCacheChecks,
      semanticManifestProvenanceAvailable,
      semanticManifestStatus,
      semanticManifestLoaded,
      semanticManifestFallbackUsed: semanticLoader?.manifestFallbackUsed === true,
      semanticManifestPath,
      semanticDictionaryCount,
      semanticLoadedDictionaryCount,
      semanticManifestAttempts,
      dialogueInputPresent: Boolean(document.querySelector("#user-input")),
      sendButtonPresent: Boolean(document.querySelector("#btn-send"))
    };
  }, bootPromiseState);

  const checks = [
    ["AgentCore instance available", diagnostics.agentAvailable],
    ["AgentCore boot completed", diagnostics.appBooted],
    ["AgentCore boot promise settled", diagnostics.bootPromiseState === "settled"],
    ["Dialogue handler available", diagnostics.handleUserAvailable],
    ["Focused thought chain engine available", diagnostics.thoughtChainAvailable],
    ["Cognition manager available", diagnostics.cognitionAvailable],
    ["Local JSZip loaded", diagnostics.jsZipAvailable],
    ["Service worker controls the app", diagnostics.serviceWorkerControlled],
    ["Logic Octopus offline cache exists", diagnostics.logicOctopusCaches.length > 0],
    [
      diagnostics.semanticManifestProvenanceAvailable
        ? "AgentCore loaded semantic dictionary manifest"
        : "Legacy AgentCore semantic dictionary state available (manifest provenance unavailable)",
      diagnostics.semanticManifestProvenanceAvailable
        ? (diagnostics.semanticManifestLoaded && diagnostics.semanticDictionaryCount > 0)
        : diagnostics.semanticLoadedDictionaryCount > 0,
    ],
    ["AgentCore loaded semantic dictionary content", diagnostics.semanticLoadedDictionaryCount > 0],
    ["Dialogue input rendered", diagnostics.dialogueInputPresent],
    ["Send button rendered", diagnostics.sendButtonPresent]
  ];

  console.log("\n[Pages smoke] Runtime diagnostics:");
  console.log(JSON.stringify(diagnostics, null, 2));
  for (const [label, passed] of checks) {
    console.log(`${passed ? "PASS" : "FAIL"}  ${label}`);
  }

  // Wait until the rendered cognitive parameters reflect a completed startup.
  let uiOnlineBeforeDialogue = false;
  try {
    await page.waitForFunction(
      () => document.getElementById("ui-sys-text")?.textContent?.trim() === "ONLINE",
      null,
      { timeout: 60000 }
    );
    uiOnlineBeforeDialogue = true;
    console.log("PASS  Cognitive UI reached ONLINE before dialogue probe");
  } catch (error) {
    checks.push(["Cognitive UI reached ONLINE before dialogue probe", false]);
    console.log("FAIL  Cognitive UI reached ONLINE before dialogue probe: " + error.message);
  }

  // Exercise the real UI path and require an AGENT-authored reply.
  let dialogueProbe = {
    uiOnlineBeforeDialogue,
    prompt: "Hello. Please reply with a short operational status.",
    userMessageObserved: false,
    assistantReplyObserved: false,
    assistantReply: null,
    uiParametersAfterReply: null,
  };
  if (diagnostics.appBooted && diagnostics.dialogueInputPresent && diagnostics.sendButtonPresent) {
    const before = await page.locator("#dialogue-log .msg").count();
    await page.locator("#user-input").fill(dialogueProbe.prompt);
    await page.locator("#btn-send").click();
    try {
      await page.waitForFunction(
        ({ initialCount }) => {
          const messages = Array.from(document.querySelectorAll("#dialogue-log .msg"));
          const newMessages = messages.slice(initialCount);
          const sender = (message) => message.querySelector(".msg-sender")?.textContent?.trim().toUpperCase();
          return newMessages.some((message) => sender(message) === "USER") &&
            newMessages.some((message) => sender(message) === "AGENT");
        },
        { initialCount: before },
        { timeout: 60000 }
      );
      dialogueProbe = await page.evaluate((prompt) => {
        const messages = Array.from(document.querySelectorAll("#dialogue-log .msg"));
        const lastAgent = messages.filter((message) =>
          message.querySelector(".msg-sender")?.textContent?.trim().toUpperCase() === "AGENT"
        ).at(-1);
        return {
          prompt,
          userMessageObserved: messages.some((message) =>
            message.querySelector(".msg-sender")?.textContent?.trim().toUpperCase() === "USER" &&
            message.querySelector(".msg-body")?.textContent?.includes(prompt)
          ),
          assistantReplyObserved: Boolean(lastAgent),
          assistantReply: lastAgent?.querySelector(".msg-body")?.textContent?.trim().slice(0, 4000) || null,
          uiParametersAfterReply: {
            state: document.getElementById("ui-sys-text")?.textContent?.trim() ?? null,
            stress: document.getElementById("ui-stress")?.textContent?.trim() ?? null,
            curiosity: document.getElementById("ui-cur")?.textContent?.trim() ?? null,
            coherence: document.getElementById("ui-coh")?.textContent?.trim() ?? null,
            presence: document.getElementById("ui-pres")?.textContent?.trim() ?? null,
            boredom: document.getElementById("ui-bor")?.textContent?.trim() ?? null,
            entropy: document.getElementById("ui-ent")?.textContent?.trim() ?? null,
            nodes: document.getElementById("ui-nodes-mind")?.textContent?.trim() ?? null,
            fitness: document.getElementById("ui-fitness-mind")?.textContent?.trim() ?? null,
            automatedActions: document.getElementById("ui-auto-acts-mind")?.textContent?.trim() ?? null,
          },
        };
      }, dialogueProbe.prompt);
      if (dialogueProbe.assistantReplyObserved) {
        console.log("PASS  Dialogue submission produced an AGENT-authored response");
        console.log("[Pages smoke] Dialogue response and cognitive parameters:");
        console.log(JSON.stringify(dialogueProbe, null, 2));
      } else {
        checks.push(["Dialogue submission produced an AGENT-authored response", false]);
        console.log("FAIL  Dialogue submission produced an AGENT-authored response");
      }
    } catch (error) {
      checks.push(["Dialogue submission produced an AGENT-authored response", false]);
      console.log("FAIL  Dialogue submission produced an AGENT-authored response: " + error.message);
    }
  }

  // Verify a cold navigation can boot again from the service-worker cache.
  let offlineReloadPassed = false;
  if (diagnostics.serviceWorkerControlled && diagnostics.logicOctopusCaches.length > 0) {
    try {
      await context.setOffline(true);
      await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
      await waitForBootedAgent(page, "Offline reload");
      offlineReloadPassed = await page.evaluate(() => {
        const agent = window.Octopus;
        return Boolean(
          navigator.serviceWorker?.controller &&
          agent?._booted &&
          agent?.thoughtChain &&
          agent?.cognition &&
          typeof agent?.handleUser === "function"
        );
      });
    } catch (error) {
      warnings.push(`Offline reload failed: ${error.message}`);
    } finally {
      await context.setOffline(false);
    }
  }
  checks.push(["Offline reload restores the cognitive application", offlineReloadPassed]);
  console.log(`${offlineReloadPassed ? "PASS" : "FAIL"}  Offline reload restores the cognitive application`);

  const isSemanticManifestRequest = (value) =>
    /\/(?:public\/)?semantic_data\/manifest\.json(?:\?|\s|$)/i.test(value);
  const manifestRecoveredByAgentCore =
    diagnostics.semanticManifestLoaded === true ||
    (!diagnostics.semanticManifestProvenanceAvailable && diagnostics.semanticLoadedDictionaryCount > 0);
  const toleratedManifestFailures = manifestRecoveredByAgentCore
    ? [
        ...failedAppRequests.filter(isSemanticManifestRequest),
        ...badAppResponses.filter(isSemanticManifestRequest),
      ]
    : [];
  const fatalFailedAppRequests = failedAppRequests.filter(
    (value) => !toleratedManifestFailures.includes(value),
  );
  const fatalBadAppResponses = badAppResponses.filter(
    (value) => !toleratedManifestFailures.includes(value),
  );

  console.log("\n[Pages smoke] Browser errors:");
  for (const error of pageErrors) console.log(`- ${error}`);
  for (const error of fatalFailedAppRequests) console.log(`- ${error}`);
  for (const error of fatalBadAppResponses) console.log(`- ${error}`);
  for (const warning of toleratedManifestFailures) {
    console.log(`WARN  Recovered semantic-manifest fallback attempt: ${warning}`);
  }
  if (!diagnostics.semanticManifestProvenanceAvailable) {
    console.log("WARN  Deployed AgentCore predates manifest provenance instrumentation; legacy loaded dictionary state was checked instead.");
  }
  for (const warning of warnings) console.log(`WARN  ${warning}`);

  if (pageErrors.length || fatalFailedAppRequests.length || fatalBadAppResponses.length || checks.some(([, passed]) => !passed)) {
    process.exitCode = 1;
  } else {
    console.log("\nAll GitHub Pages browser smoke checks passed.");
  }
} finally {
  await browser.close();
}
