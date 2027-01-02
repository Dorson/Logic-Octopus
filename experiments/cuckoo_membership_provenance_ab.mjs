#!/usr/bin/env node
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";

function requiredDirectory(name) {
  const value = process.env[name];
  if (!value) throw new Error(name + " is required");
  return path.resolve(value);
}

async function loadRuntime(root) {
  const load = relativePath => import(pathToFileURL(path.join(root, relativePath)).href);
  const [
    cuckooModule,
    consistencyModule,
    assumptionModule,
    toolsModule,
    structsModule,
    bitIntelModule,
  ] = await Promise.all([
    load("src/intel/BitwiseEpistemicCuckoo.js"),
    load("src/engine/ConsistencyEngine.js"),
    load("src/engine/AssumptionVerificationEngine.js"),
    load("src/tools/LogicTools.js"),
    load("src/core/structs.js"),
    load("src/BitIntel.js"),
  ]);
  return {
    BitwiseEpistemicCuckoo: cuckooModule.BitwiseEpistemicCuckoo,
    ConsistencyEngine: consistencyModule.ConsistencyEngine,
    AssumptionVerificationEngine: assumptionModule.AssumptionVerificationEngine,
    registerLogicTools: toolsModule.registerLogicTools,
    SDR: structsModule.SDR,
    BitIntel: bitIntelModule.BitIntel,
  };
}

function makeAgent() {
  return {
    graph: { nodes: new Map(), activeNodeSet: new Set() },
    ctxSDR: null,
    memory: null,
    reasoning: null,
    temporalEngine: null,
    theoryOfMind: {
      simulatePerspective: () => ({ isFalseBelief: true }),
    },
  };
}

function registerTools(runtime, cuckoo) {
  const tools = new Map();
  runtime.registerLogicTools({
    agent: { epistemicCuckoo: cuckoo },
    _nat(name, handler, description = "", argsDef = []) {
      tools.set(name, { name, handler, description, argsDef });
    },
  });
  return tools;
}

async function main() {
  const baselineRoot = requiredDirectory("BASELINE_DIR");
  const candidateRoot = requiredDirectory("CANDIDATE_DIR");
  const baselineSha = process.env.BASELINE_SHA || null;
  const candidateSha = process.env.CANDIDATE_SHA || null;
  const baselineLockSha256 = process.env.BASELINE_LOCK_SHA256 || null;
  const candidateLockSha256 = process.env.CANDIDATE_LOCK_SHA256 || null;
  if (!baselineSha || !candidateSha || baselineSha === candidateSha) {
    throw new Error("Distinct exact BASELINE_SHA and CANDIDATE_SHA are required");
  }

  const baseline = await loadRuntime(baselineRoot);
  const candidate = await loadRuntime(candidateRoot);
  // The target methods only need the epistemicCuckoo slot. Avoid constructing
  // the full application MemoryOrchestrator (and its unrelated subsystems) in
  // this isolated deterministic comparison.
  globalThis[Symbol.for("logic_octopus.bitintel_singleton")] = {};

  const statement = "synthetic claim that the system has no independent evidence for";
  const arbitraryClaim = "arbitrary caller supplied axiom";

  // The baseline API allowed a caller-selected AXIOMATIC tier. The candidate
  // API rejects that same request. Seed candidate legacy tiers directly below
  // to model an old in-memory index that may survive a code upgrade.
  const baselineCuckoo = new baseline.BitwiseEpistemicCuckoo(128);
  const baselineAxiomAccepted = baselineCuckoo.registerFact(statement, "AXIOMATIC");
  assert.equal(baselineAxiomAccepted, true);
  assert.equal(baselineCuckoo.registerFact(statement, "EMPIRICAL"), true);

  const candidateCuckoo = new candidate.BitwiseEpistemicCuckoo(128);
  const candidateAxiomAccepted = candidateCuckoo.registerFact(arbitraryClaim, "AXIOMATIC");
  assert.equal(candidateAxiomAccepted, false);
  assert.equal(candidateCuckoo.filters.AXIOMATIC.add(statement), true);
  assert.equal(candidateCuckoo.filters.EMPIRICAL.add(statement), true);

  const baselinePresence = baselineCuckoo.evaluateEpistemicPresence(statement, "ANY");
  const candidatePresence = candidateCuckoo.evaluateEpistemicPresence(statement, "ANY");

  baseline.BitIntel.epistemicCuckoo = baselineCuckoo;
  const baselineEntrenchment = new baseline.ConsistencyEngine({
    agent: makeAgent(),
    logicEngine: null,
  }).evaluateEpistemicEntrenchment(statement);
  const baselineAssumption = new baseline.AssumptionVerificationEngine(makeAgent())
    .crossVerifyAssumptionWithSelfReasoning(
      statement,
      baseline.SDR.simHash(statement),
    );

  candidate.BitIntel.epistemicCuckoo = candidateCuckoo;
  const candidateEntrenchment = new candidate.ConsistencyEngine({
    agent: makeAgent(),
    logicEngine: null,
  }).evaluateEpistemicEntrenchment(statement);
  const candidateAssumption = new candidate.AssumptionVerificationEngine(makeAgent())
    .crossVerifyAssumptionWithSelfReasoning(
      statement,
      candidate.SDR.simHash(statement),
    );

  const baselineTools = registerTools(baseline, baselineCuckoo);
  const candidateTools = registerTools(candidate, candidateCuckoo);
  const baselineQuery = baselineTools.get("epistemic_cuckoo_query").handler(statement + " | ANY");
  const candidateQuery = candidateTools.get("epistemic_cuckoo_query").handler(statement + " | ANY");
  const baselineRegistration = baselineTools.get("epistemic_cuckoo_register")
    .handler(arbitraryClaim + " | AXIOMATIC");
  const candidateRegistration = candidateTools.get("epistemic_cuckoo_register")
    .handler(arbitraryClaim + " | AXIOMATIC");

  const checks = {
    identicalDependencyLocks: Boolean(baselineLockSha256) && baselineLockSha256 === candidateLockSha256,
    baselineCallerCouldAssignAxiom: baselineAxiomAccepted === true,
    candidateRejectsCallerAssignedAxiom: candidateAxiomAccepted === false &&
      candidateCuckoo.hasMembership(arbitraryClaim, "ANY") === false,
    baselineMembershipWasPresentedAsVerified: baselinePresence.verified === true &&
      /confirmed as verified/i.test(baselinePresence.verificationSentence),
    candidateMembershipIsNotVerification: candidatePresence.membershipFound === true &&
      candidatePresence.verified === false &&
      candidatePresence.independentEvidenceValidated === false &&
      candidatePresence.claimTruthStatus === "UNVERIFIED",
    baselineAxiomMembershipForcedMaximumEntrenchment: baselineEntrenchment === 1,
    candidateLegacyMembershipDoesNotPromoteEntrenchment: candidateEntrenchment < 1 &&
      candidateEntrenchment === 0.5,
    baselineAxiomMembershipOverrodeFalseBeliefPenalty:
      baselineAssumption.subsystemScores.epistemicCoherence === 1,
    candidatePreservesFalseBeliefPenalty:
      candidateAssumption.subsystemScores.epistemicCoherence === 0.2,
    candidateAssumptionRemainsUnverified:
      candidateAssumption.independentEvidenceValidated === false &&
      candidateAssumption.claimTruthStatus === "UNVERIFIED",
    baselineToolUsedVerifiedWording:
      /VERIFIED \(Present in Cuckoo Filter\)/.test(baselineQuery),
    candidateToolExplicitlyLeavesClaimUnverified:
      /MATCHING FINGERPRINT FOUND/.test(candidateQuery) &&
      /Claim truth: UNVERIFIED/.test(candidateQuery) &&
      /Independent evidence: NOT VALIDATED/.test(candidateQuery) &&
      !/\bVERIFIED\b/.test(candidateQuery),
    baselineRegistrationToolAcceptedCallerTier:
      /REGISTERED/.test(baselineRegistration),
    candidateRegistrationToolRejectedCallerTier:
      /Registration rejected/.test(candidateRegistration),
  };

  const failedChecks = Object.entries(checks)
    .filter(([, passed]) => passed !== true)
    .map(([name]) => name);

  const report = {
    schema: "logic-octopus.cuckoo-membership-provenance-ab",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: failedChecks.length === 0 ? "PASS_TARGETED_TRUST_BOUNDARY_CORRECTION" : "FAIL",
    baselineSha,
    candidateSha,
    dependencyLocks: { baselineSha256: baselineLockSha256, candidateSha256: candidateLockSha256 },
    promptSet: "deterministic direct-runtime probe; identical synthetic claim and false-belief context in both checkouts",
    baseline: {
      callerTierRegistrationAccepted: baselineAxiomAccepted,
      presence: baselinePresence,
      entrenchment: baselineEntrenchment,
      assumptionEpistemicCoherence: baselineAssumption.subsystemScores.epistemicCoherence,
      assumptionClaimTruthStatus: baselineAssumption.claimTruthStatus ?? "LEGACY_FIELD_ABSENT",
      queryOutput: baselineQuery,
      registrationOutput: baselineRegistration,
    },
    candidate: {
      callerTierRegistrationAccepted: candidateAxiomAccepted,
      legacyAxiomaticMembershipSeeded: candidateCuckoo.hasMembership(statement, "AXIOMATIC"),
      legacyEmpiricalMembershipSeeded: candidateCuckoo.hasMembership(statement, "EMPIRICAL"),
      presence: candidatePresence,
      entrenchment: candidateEntrenchment,
      assumptionEpistemicCoherence: candidateAssumption.subsystemScores.epistemicCoherence,
      assumptionIndependentEvidenceValidated: candidateAssumption.independentEvidenceValidated,
      assumptionClaimTruthStatus: candidateAssumption.claimTruthStatus,
      queryOutput: candidateQuery,
      registrationOutput: candidateRegistration,
    },
    checks,
    failedChecks,
    interpretation: {
      passMeaning: "The baseline's unsafe membership-to-verification escalations are reproduced, and the candidate removes them while retaining approximate membership lookup.",
      notAClaim: "This is a targeted epistemic trust-boundary correctness comparison, not a general intelligence or broad dialogue-quality measurement.",
    },
  };

  const outputPath = process.env.CUCKOO_AB_OUT || "artifacts/cuckoo-provenance-ab/report.json";
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    report: outputPath,
    status: report.status,
    baselineSha,
    candidateSha,
    passedChecks: Object.values(checks).filter(Boolean).length,
    totalChecks: Object.keys(checks).length,
    failedChecks,
    baselineEntrenchment,
    candidateEntrenchment,
    baselineAssumptionCoherence: baselineAssumption.subsystemScores.epistemicCoherence,
    candidateAssumptionCoherence: candidateAssumption.subsystemScores.epistemicCoherence,
  }, null, 2));
  assert.equal(report.status, "PASS_TARGETED_TRUST_BOUNDARY_CORRECTION", failedChecks.join(", "));
  process.exit(0);
}

main().catch(error => {
  console.error("[Cuckoo provenance A/B] FAIL:", error?.stack || error);
  process.exitCode = 1;
});
