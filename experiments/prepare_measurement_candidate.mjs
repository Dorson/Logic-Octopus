#!/usr/bin/env node
/**
 * Build a disposable candidate tree for browser A/B testing.
 *
 * The checked-out repository and its production source files are never modified.
 * Only /tmp/logic-octopus-measurement-candidate is patched and built.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = process.cwd();
const outputDir = process.env.MEASUREMENT_CANDIDATE_DIR ||
  "/tmp/logic-octopus-measurement-candidate";
const scriptDir = path.dirname(fileURLToPath(import.meta.url));

const excluded = new Set([
  ".git",
  "node_modules",
  "dist",
  "coverage",
  ".turbo",
  ".cache",
  "playwright-report",
  "test-results",
]);

await fs.rm(outputDir, { recursive: true, force: true });
await fs.cp(repoRoot, outputDir, {
  recursive: true,
  filter(source) {
    const relative = path.relative(repoRoot, source);
    if (!relative) return true;
    const first = relative.split(path.sep)[0];
    return !excluded.has(first) && first !== ".env" && !first.startsWith(".env.");
  },
});

const nodeModules = path.join(repoRoot, "node_modules");
const candidateNodeModules = path.join(outputDir, "node_modules");
await fs.symlink(nodeModules, candidateNodeModules, "dir");

const reasoningPath = path.join(outputDir, "src/engine/ReasoningEngine.js");
const modulePath = path.join(outputDir, "src/engine/MeasurementInference.js");
const source = await fs.readFile(reasoningPath, "utf8");
const alreadyIntegrated =
  source.includes('import { inferUncalibratedMeasurements } from "./MeasurementInference.js";') &&
  source.includes("const measurementInference = inferUncalibratedMeasurements(text);");
if (!alreadyIntegrated) {
  throw new Error("Expected source candidate to include measurement inference integration.");
}
if (!(await fs.stat(modulePath).catch(() => null))) {
  const moduleSource = await fs.readFile(
    path.join(scriptDir, "measurement_inference_candidate.mjs"),
    "utf8",
  );
  await fs.writeFile(modulePath, moduleSource, "utf8");
}

console.log(JSON.stringify({
  candidateDir: outputDir,
  sourceCheckoutModified: false,
  patchedFiles: [
    "src/engine/ReasoningEngine.js",
    "src/engine/MeasurementInference.js",
  ],
}));
