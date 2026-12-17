import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Pages smoke waits for AgentCore boot and reports cognitive engines as separate checks", async () => {
  const source = await readFile(
    new URL("./smoke_github_pages_browser.mjs", import.meta.url),
    "utf8",
  );

  assert.match(source, /window\.Octopus\._booted === true/);
  assert.match(source, /readiness snapshot/);
  assert.match(source, /thoughtChainAvailable/);
  assert.match(source, /cognitionAvailable/);
  assert.match(source, /Focused thought chain engine available/);
  assert.match(source, /Cognition manager available/);
  assert.match(source, /bootPromiseState === "settled"/);
});

test("Pages smoke verifies the AgentCore semantic loader rather than making diagnostic URL guesses", async () => {
  const source = await readFile(
    new URL("./smoke_github_pages_browser.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /const semanticLoader = agent\?\.semanticDataLoader/);
  assert.match(source, /semanticLoader\?\.resolvedManifestUrl/);
  assert.match(source, /semanticLoader\?\.manifestFallbackUsed !== true/);
  assert.match(source, /semanticLoadedDictionaryCount/);
  assert.doesNotMatch(source, /for \(const relativePath of \[\s*"public\/semantic_data\/manifest\.json"/);
  assert.match(source, /manifestRecoveredByAgentCore/);
});

test("smoke distinguishes strict candidate manifest provenance from legacy deployed builds", async () => {
  const source = await readFile(
    new URL("./smoke_github_pages_browser.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /semanticManifestProvenanceAvailable/);
  assert.match(source, /LEGACY_UNINSTRUMENTED/);
  assert.match(source, /Legacy AgentCore semantic dictionary state available/);
  assert.match(source, /diagnostics\.semanticLoadedDictionaryCount > 0/);
  assert.match(source, /diagnostics\.semanticManifestLoaded && diagnostics\.semanticDictionaryCount > 0/);
});

test("SemanticDataLoader deduplicates manifest and dictionary paths and records real manifest provenance", async () => {
  const source = await readFile(
    new URL("../src/agent/SemanticDataLoader.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /new Set\(candidateUrls\)/);
  assert.match(source, /candidateUrls\.length === 0/);
  assert.match(source, /resolvedManifestUrl = url/);
  assert.match(source, /manifestFallbackUsed = true/);
  assert.match(source, /manifestFetchAttempts/);
  assert.match(source, /\[408, 425, 429, 500, 502, 503, 504\]/);
});

test("production browser smoke logs and propagates pipeline failures", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/logic-octopus-production-browser.yml", import.meta.url),
    "utf8",
  );
  const stepStart = workflow.indexOf("- name: Run real Chromium smoke test against GitHub Pages");
  assert.ok(stepStart >= 0, "missing production browser smoke workflow step");
  const nextStep = workflow.indexOf("\n      - name:", stepStart + 1);
  const step = workflow.slice(stepStart, nextStep < 0 ? undefined : nextStep);
  assert.match(step, /shell:\s*bash/);
  assert.match(step, /npm run smoke:pages 2>&1 \| tee browser-smoke\.log/);
});
