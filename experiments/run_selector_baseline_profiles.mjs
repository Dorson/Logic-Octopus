#!/usr/bin/env node
/**
 * Run two additional, sequential 60-second baseline profiles on the exact same
 * source SHA, observer SHA, prompt pack, lockfile and browser workflow environment.
 * Profile 01 is the primary PR browser dialogue step; this runner produces 02 and 03.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./live_cognitive_output_test.mjs", import.meta.url));
const PROFILES = [
  { id: "02", output: "artifacts/flywheel/selector-baseline-aa-02.json" },
  { id: "03", output: "artifacts/flywheel/selector-baseline-aa-03.json" },
];
const CHILD_TIMEOUT_MS = 7 * 60 * 1000;

function required(name) {
  const value = process.env[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Missing required environment identity: ${name}`);
  }
  return value;
}

function runProfile(profile, index) {
  const trialId = `issue105-selector-aa-${profile.id}`;
  const output = path.resolve(profile.output);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.rmSync(output, { force: true });

  const env = {
    ...process.env,
    COGNITIVE_TRIAL_ID: trialId,
    COGNITIVE_OUTPUT_AUDIT_OUT: output,
    COGNITIVE_OUTPUT_AUDIT_MS: "60000",
    EXPECT_REFLECTION_GATE: "false",
    EXPECT_NARRATIVE_QA_SKIP: "true",
  };

  console.log(`\n[A/A ${index + 2}/3] Starting ${trialId}`);
  console.log(`[A/A ${index + 2}/3] Source ${env.COGNITIVE_SOURCE_SHA}; observer ${env.COGNITIVE_OBSERVER_HARNESS_SHA}`);

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT], {
      cwd: process.cwd(),
      env,
      stdio: "inherit",
    });
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      const forceKill = setTimeout(() => child.kill("SIGKILL"), 5_000);
      forceKill.unref();
    }, CHILD_TIMEOUT_MS);

    child.once("error", error => {
      clearTimeout(timeout);
      reject(new Error(`${trialId} failed to start: ${error.message}`));
    });
    child.once("close", (code, signal) => {
      clearTimeout(timeout);
      if (timedOut) {
        reject(new Error(`${trialId} exceeded the ${CHILD_TIMEOUT_MS}ms child timeout`));
        return;
      }
      if (code !== 0) {
        reject(new Error(`${trialId} exited with code ${code} (signal ${signal || "none"})`));
        return;
      }
      if (!fs.existsSync(output)) {
        reject(new Error(`${trialId} exited successfully but did not write ${output}`));
        return;
      }
      let report;
      try {
        report = JSON.parse(fs.readFileSync(output, "utf8"));
      } catch (error) {
        reject(new Error(`${trialId} produced invalid JSON: ${error.message}`));
        return;
      }
      if (report.sourceSha !== env.COGNITIVE_SOURCE_SHA ||
          report.observerHarnessSha !== env.COGNITIVE_OBSERVER_HARNESS_SHA ||
          report.trialId !== trialId ||
          report.observationWindowMs !== 60_000 ||
          report.expectedReflectionGate !== false ||
          report.expectedNarrativeQASkip !== true) {
        reject(new Error(`${trialId} report identity does not match the requested exact-SHA 60-second baseline profile`));
        return;
      }
      if (report.promotionEligible !== true) {
        reject(new Error(`${trialId} was not promotionEligible; inspect the retained JSON report`));
        return;
      }
      console.log(`[A/A ${index + 2}/3] Wrote ${profile.output}; promotionEligible=${report.promotionEligible}`);
      resolve({ trialId, output: profile.output, promotionEligible: true });
    });
  });
}

async function main() {
  required("PAGES_URL");
  required("COGNITIVE_SOURCE_SHA");
  required("COGNITIVE_OBSERVER_HARNESS_SHA");
  required("COGNITIVE_DEPENDENCY_LOCK_SHA256");
  if (process.env.EXPECT_NARRATIVE_QA_SKIP !== "true") {
    throw new Error("Repeated baseline profiles require the explicit narrative QA skip contract");
  }
  const results = [];
  for (let index = 0; index < PROFILES.length; index++) {
    results.push(await runProfile(PROFILES[index], index));
  }
  console.log(JSON.stringify({ status: "COLLECTED", profiles: results }, null, 2));
}

main().catch(error => {
  console.error("[A/A] Baseline profile collection failed:", error);
  process.exitCode = 1;
});
