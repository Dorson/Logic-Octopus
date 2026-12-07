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
let source = await fs.readFile(reasoningPath, "utf8");

const importAnchor =
  'import { QuantumCognitionEngine } from "./QuantumCognitionEngine.js";';
const importPatch =
  importAnchor + '\nimport { inferUncalibratedMeasurements } from "./MeasurementInference.js";';

if (!source.includes(importAnchor)) {
  throw new Error("Candidate patch refused: ReasoningEngine import anchor not found.");
}
if (source.includes("inferUncalibratedMeasurements")) {
  throw new Error("Candidate patch refused: measurement helper already present.");
}
source = source.replace(importAnchor, importPatch);

const handlerAnchor = [
  '    if (t.startsWith("action:") || t.startsWith("/") || t.startsWith("help") || t.startsWith("reset")) {',
  "      return null;",
  "    }",
  "",
].join("\n");
const handlerPatch = handlerAnchor + [
  "    // Experimental route: explicitly unknown measurement calibration.",
  "    // This patch exists only in the disposable benchmark copy.",
  "    const measurementInference = inferUncalibratedMeasurements(text);",
  "    if (measurementInference) return measurementInference;",
  "",
].join("\n");

if (!source.includes(handlerAnchor)) {
  throw new Error("Candidate patch refused: handleConversation guard anchor not found.");
}
source = source.replace(handlerAnchor, handlerPatch);
await fs.writeFile(reasoningPath, source, "utf8");

const moduleSource = await fs.readFile(
  path.join(scriptDir, "measurement_inference_candidate.mjs"),
  "utf8",
);
await fs.writeFile(
  path.join(outputDir, "src/engine/MeasurementInference.js"),
  moduleSource,
  "utf8",
);

console.log(JSON.stringify({
  candidateDir: outputDir,
  sourceCheckoutModified: false,
  patchedFiles: [
    "src/engine/ReasoningEngine.js",
    "src/engine/MeasurementInference.js",
  ],
}));
