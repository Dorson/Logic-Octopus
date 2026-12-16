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
