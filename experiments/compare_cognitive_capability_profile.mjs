#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  compareCognitiveCapabilityRuns,
} from "./cognitive_capability_profile.mjs";

function readPathList(name) {
  const raw = process.env[name];
  if (!raw) return [];
  let values;
  try {
    values = JSON.parse(raw);
  } catch (error) {
    throw new Error(name + " must be a JSON array of report paths: " + error.message);
  }
  if (!Array.isArray(values) || values.some(value => typeof value !== "string" || !value.trim())) {
    throw new TypeError(name + " must be an array of non-empty file paths");
  }
  return values;
}

async function readReports(paths, label) {
  return Promise.all(paths.map(async (reportPath, index) => {
    const absolute = path.resolve(reportPath);
    try {
      return JSON.parse(await readFile(absolute, "utf8"));
    } catch (error) {
      throw new Error(label + " report " + index + " could not be read from " + absolute + ": " + error.message);
    }
  }));
}

const outputPath = process.env.COGNITIVE_CAPABILITY_PROFILE_OUT ||
  "artifacts/cognitive-capability/cognitive-capability-profile.json";

try {
  const baselinePaths = readPathList("COGNITIVE_BASELINE_REPORTS");
  const candidatePaths = readPathList("COGNITIVE_CANDIDATE_REPORTS");
  const [baselineReports, candidateReports] = await Promise.all([
    readReports(baselinePaths, "Baseline"),
    readReports(candidatePaths, "Candidate"),
  ]);

  const report = compareCognitiveCapabilityRuns({
    baselineReports,
    candidateReports,
    expectedBaselineSha: process.env.BASELINE_SHA,
    expectedCandidateSha: process.env.CANDIDATE_SHA,
    expectedObserverHarnessSha: process.env.OBSERVER_HARNESS_SHA,
    minimumObservationMs: Number(process.env.COGNITIVE_MIN_OBSERVATION_MS) || 300_000,
  });

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    report: outputPath,
    status: report.status,
    baselineSourceSha: report.baseline?.sourceSha ?? process.env.BASELINE_SHA ?? null,
    candidateSourceSha: report.candidate?.sourceSha ?? process.env.CANDIDATE_SHA ?? null,
    baselineSamples: report.baselineSampleCount ?? report.baseline?.sampleCount ?? 0,
    candidateSamples: report.candidateSampleCount ?? report.candidate?.sampleCount ?? 0,
    materialRegressionCount: report.materialRegressionCount ?? null,
    failures: report.failures || [],
    reason: report.reason || null,
  }, null, 2));

  if (report.status !== "PASS") process.exitCode = 1;
} catch (error) {
  const failure = {
    schema: "logic-octopus.cognitive-capability-comparison",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: "FAIL",
    failures: [error?.stack || error?.message || String(error)],
  };
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(failure, null, 2) + "\n");
  console.error("[cognitive-capability-profile] FAIL:", error);
  process.exitCode = 1;
}
