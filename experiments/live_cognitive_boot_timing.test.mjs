import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const runnerPath = new URL("./live_cognitive_output_test.mjs", import.meta.url);

test("boot time is frozen immediately after app readiness and boot-promise resolution", async () => {
  const source = await readFile(runnerPath, "utf8");
  const navigationStart = source.indexOf("const navigationStart = performance.now();");
  const navigation = source.indexOf("await page.goto(TARGET_URL", navigationStart);
  const appReady = source.indexOf("await page.waitForFunction(", navigation);
  const bootPromise = source.indexOf("const bootPromiseState = await page.evaluate", appReady);
  const bootPromiseEnd = source.indexOf(
    "\n\n  // Freeze the boot measurement at the readiness boundary.",
    bootPromise,
  );
  const bootCapture = source.indexOf(
    "const bootTimeMs = round(performance.now() - navigationStart);",
    bootPromiseEnd,
  );
  const instrumentation = source.indexOf("await page.evaluate(maxEvents => {", bootCapture);
  const dialogueLoop = source.indexOf("for (const turn of turns)", instrumentation);
  const observation = source.indexOf("const observationStartedAt = performance.now();", dialogueLoop);
  const report = source.indexOf("  report = {", observation);
  const reportBootField = source.indexOf("    bootTimeMs,", report);
  const finalReportEnd = source.indexOf("\n  };", reportBootField);

  assert.notEqual(navigationStart, -1, "timer must start before navigation");
  assert.ok(navigation > navigationStart, "navigation must occur after timer start");
  assert.ok(appReady > navigation, "application readiness must follow navigation");
  assert.ok(bootPromise > appReady, "boot promise must be observed after app readiness");
  assert.ok(bootPromiseEnd > bootPromise, "boot promise state must finish before timing is frozen");
  assert.ok(bootCapture > bootPromiseEnd, "boot time must be captured after boot promise state");
  assert.ok(instrumentation > bootCapture, "telemetry instrumentation must start after boot time is frozen");
  assert.ok(dialogueLoop > instrumentation, "dialogue prompts must occur after boot time is frozen");
  assert.ok(observation > dialogueLoop, "autonomous observation must occur after boot time is frozen");
  assert.ok(report > observation, "report must be built after observations");
  assert.ok(reportBootField > report, "report must use the previously captured boot time");
  assert.ok(finalReportEnd > reportBootField, "boot time must be inside the final report object");
  assert.equal(
    (source.match(/const bootTimeMs = round\(performance\.now\(\) - navigationStart\);/g) || []).length,
    1,
    "boot time must be captured exactly once",
  );
  assert.equal(
    source.includes("bootTimeMs: round(performance.now() - navigationStart),"),
    false,
    "the report must not recalculate boot time after the observation window",
  );
});

test("production feed audit records the exact source SHA separately from the workflow merge SHA", async () => {
  const source = await readFile(
    new URL("./production_cognitive_feed_audit.mjs", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /const HEAD_SHA = process\.env\.COGNITIVE_SOURCE_SHA \|\| process\.env\.GITHUB_SHA \|\| null;/,
  );
  assert.match(source, /const WORKFLOW_SHA = process\.env\.GITHUB_SHA \|\| null;/);
  assert.match(source, /commitSha: HEAD_SHA/);
  assert.match(source, /workflowSha: WORKFLOW_SHA/);
});

test("boot timing failures remain explicit rather than becoming valid duration samples", async () => {
  const source = await readFile(runnerPath, "utf8");
  assert.match(source, /const bootPromiseState = await page\.evaluate/);
  assert.match(source, /promise\.then\(\(\) => "settled"\)\.catch\(\(\) => "rejected"\)/);
  assert.match(source, /resolve\("timed-out"\)/);
  assert.match(source, /bootPromiseState,/);
});
