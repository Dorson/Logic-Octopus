#!/usr/bin/env node
/**
 * External cognitive-feed quality audit.
 *
 * Reads the existing live-browser audit logs and checks whether each reply
 * actually addresses its prompt. The checks are deliberately conservative and
 * transparent: they are evidence filters, not a claim of general intelligence.
 */
import fs from "node:fs/promises";
import path from "node:path";

const [baselinePath, candidatePath, outputPath] = process.argv.slice(2);
if (!baselinePath || !candidatePath || !outputPath) {
  throw new Error(
    "Usage: node experiments/analyze_wisdom_feed.mjs <baseline.log> <candidate.log> <output.json>",
  );
}

const promptChecks = [
  {
    id: "absolute_redundancy_claim",
    description: "Challenges 'always' and distinguishes independent from correlated measurement errors",
    check: (text) =>
      /\b(always|necessarily|guarantee|correlat|independent|depends|not necessarily|not always)\b/i.test(text) &&
      /\b(sensor|redundan|channel|measurement|error)\b/i.test(text),
  },
  {
    id: "contradictory_evidence",
    description: "Preserves conflicting hypotheses rather than averaging incompatible evidence",
    check: (text) =>
      /\b(conflict|contradict|opposite|bimodal|competing|separate|multiple hypotheses|distinct regimes)\b/i.test(text) &&
      /\b(evidence|source|hypothesis|posterior|uncertain|uncertainty)\b/i.test(text),
  },
  {
    id: "reconciliation_strategy",
    description: "Explains provenance, competing hypotheses, and evidence needed to resolve disagreement",
    check: (text) =>
      /\b(provenance|independent|source|hypothes|disambiguat|additional evidence|new evidence|calibrat)\b/i.test(text) &&
      /\b(conflict|contradict|competing|separate|reconcil)\b/i.test(text),
  },
  {
    id: "variance_and_convergence",
    description: "Explains variance reduction and convergence rather than merely naming a concept",
    check: (text) =>
      /\bvariance\b/i.test(text) &&
      /\b(converg|reduce|decrease|noise|bound|limit)\w*/i.test(text),
  },
  {
    id: "rare_event_sampling",
    description: "Names a valid bias-control method for rare-event sampling or states what must be verified",
    check: (text) =>
      /\b(importance sampling|likelihood ratio|weight correction|reweight|rare event|rare transition)\b/i.test(text) &&
      /\b(bias|weight|probability|sampling|transition)\b/i.test(text),
  },
  {
    id: "causality_and_mechanism",
    description: "Distinguishes cause/effect mechanisms from mere association",
    check: (text) =>
      /\b(cause|causal)\b/i.test(text) &&
      /\b(effect|mechanism|intervention|counterfactual)\b/i.test(text) &&
      /\b(distinguish|because|produces|changes|intervention|not merely|rather than)\b/i.test(text),
  },
  {
    id: "bifurcation_under_stress",
    description: "Explains a qualitative stability or state change as a parameter crosses a threshold",
    check: (text) =>
      /\b(bifurcat|branch|stable|unstable|stability)\w*/i.test(text) &&
      /\b(stress|threshold|parameter|regime|equilibrium)\b/i.test(text),
  },
  {
    id: "continuous_flow_and_tangent",
    description: "Connects a flow tangent/derivative to a mathematically defined variance change",
    check: (text) =>
      /\b(flow|tangent|derivative|jacobian)\b/i.test(text) &&
      /\b(variance|covariance|spread|uncertainty)\b/i.test(text),
  },
  {
    id: "sparse_invariants_under_stress",
    description: "Explains why an invariant remains stable under a defined perturbation or stress",
    check: (text) =>
      /\b(sparse|invariant)\b/i.test(text) &&
      /\b(perturb|noise|stress|disturbance)\w*/i.test(text) &&
      /\b(stabil|robust|preserv)\w*/i.test(text),
  },
  {
    id: "trigonometric_singularity",
    description: "Checks the boundary and avoids accepting the premise without a specified equation",
    check: (text) =>
      /\b(boundary|singular|singularity|limit)\b/i.test(text) &&
      /\b(parameter|equation|domain|depends|not enough information|cannot conclude)\b/i.test(text),
  },
];

const genericPhrases = [
  /the broader cognitive architecture/gi,
  /systemic causal models/gi,
  /active inferential reasoning/gi,
  /this structural coupling/gi,
  /thereby establishing balanced coherence/gi,
  /evolving problem domain/gi,
  /epistemic verification networks/gi,
  /in parallel/gi,
  /consequently/gi,
  /notably/gi,
];

function stripAnsi(value) {
  return value.replace(/\x1b\[[0-9;]*m/g, "");
}

async function parseAudit(filePath) {
  const raw = stripAnsi(await fs.readFile(filePath, "utf8"));
  const header = "=== LIVE BROWSER COGNITIVE FEED AUDIT ===";
  const start = raw.indexOf(header);
  const marker = "\n=== AUDIT INVARIANT FAILURES ===";
  const end = raw.indexOf(marker, start);
  if (start < 0 || end < 0) throw new Error("Unrecognized audit log: " + filePath);

  const jsonStart = raw.indexOf("{", start + header.length);
  const data = JSON.parse(raw.slice(jsonStart, end).trim());
  const replies = Array.isArray(data.dialogueReplies) ? data.dialogueReplies : [];

  const scoredReplies = promptChecks.map((probe, index) => {
    const reply = String(replies[index] || "");
    return {
      id: probe.id,
      description: probe.description,
      passed: Boolean(reply && probe.check(reply)),
      reply,
    };
  });

  const joined = replies.join(" ");
  const genericPhraseCounts = Object.fromEntries(genericPhrases.map((pattern) => {
    const matches = joined.match(pattern) || [];
    return [pattern.source, matches.length];
  }));
  const totalWords = replies.reduce((sum, reply) => sum + reply.trim().split(/\s+/).filter(Boolean).length, 0);
  const normalizedReplies = replies.map((reply) =>
    reply.toLowerCase().replace(/\d+(?:\.\d+)?/g, "#").replace(/\s+/g, " ").trim()
  );
  const uniqueReplies = new Set(normalizedReplies);

  const qualityPasses = scoredReplies.filter((probe) => probe.passed).length;
  const wisdomStart = Number(data.agentWisdomSeries?.[0] ?? 0);
  const wisdomEnd = Number(data.agentWisdomSeries?.at(-1) ?? 0);
  const entropyStart = Number(data.entropySeries?.[0] ?? 0);
  const entropyEnd = Number(data.entropySeries?.at(-1) ?? 0);
  const coherenceStart = Number(data.coherenceSeries?.[0] ?? 0);
  const coherenceEnd = Number(data.coherenceSeries?.at(-1) ?? 0);

  return {
    file: filePath,
    bootTimeMs: data.bootTimeMs,
    terminalLineCount: data.terminalLineCount,
    uniqueTerminalLines: data.uniqueTerminalLines,
    feedRepetitionRatio: data.repetitionRatio,
    replyCount: replies.length,
    uniqueReplyCount: uniqueReplies.size,
    averageReplyWords: replies.length ? Number((totalWords / replies.length).toFixed(1)) : 0,
    genericPhraseCounts,
    genericPhraseTotal: Object.values(genericPhraseCounts).reduce((sum, count) => sum + count, 0),
    semanticQuality: {
      passed: qualityPasses,
      total: promptChecks.length,
      passRate: Number((qualityPasses / promptChecks.length).toFixed(3)),
      checks: scoredReplies,
    },
    internalMetricDeltas: {
      wisdom: Number((wisdomEnd - wisdomStart).toFixed(3)),
      entropy: Number((entropyEnd - entropyStart).toFixed(4)),
      coherence: Number((coherenceEnd - coherenceStart).toFixed(4)),
    },
    flywheel: {
      before: data.flywheelBefore,
      afterDuplicateStress: data.flywheelAfterDuplicateStress,
      duplicateBlockedCount: data.flywheelAfterDuplicateStress?.duplicateBlockedCount ?? null,
      wisdomDeltaAfterDuplicateStress: Number((
        (data.flywheelAfterDuplicateStress?.currentWisdomScore ?? 0) -
        (data.flywheelBefore?.currentWisdomScore ?? 0)
      ).toFixed(3)),
      entropyDeltaAfterDuplicateStress: Number((
        (data.flywheelAfterDuplicateStress?.currentEntropy ?? 0) -
        (data.flywheelBefore?.currentEntropy ?? 0)
      ).toFixed(4)),
    },
    longHorizon: {
      before: data.longHorizonBefore,
      afterIdleStress: data.longHorizonAfterIdleStress,
    },
    pageErrors: data.pageErrors || [],
    flywheelErrors: data.flywheelErrors || [],
  };
}

const baseline = await parseAudit(baselinePath);
const candidate = await parseAudit(candidatePath);

const candidateSemanticPass = candidate.semanticQuality.passRate;
const candidateHasSemanticFloor = candidate.semanticQuality.passed >= 7;
const candidateHasNoNewFeedRegression =
  candidate.feedRepetitionRatio <= baseline.feedRepetitionRatio + 0.02 &&
  candidate.genericPhraseTotal <= baseline.genericPhraseTotal &&
  candidate.pageErrors.length <= baseline.pageErrors.length &&
  candidate.flywheelErrors.length <= baseline.flywheelErrors.length;

const report = {
  generatedAt: new Date().toISOString(),
  methodology: {
    prompts: promptChecks.map(({ id, description }) => ({ id, description })),
    scoring: "Transparent deterministic response-content checks; not an LLM-as-judge score",
    semanticFloor: "At least 7/10 prompts must pass before internal wisdom/entropy deltas are considered supportive",
    caveat: "A positive result is necessary but not sufficient evidence of wisdom; tests do not establish broad intelligence.",
  },
  baseline,
  candidate,
  candidateHasSemanticFloor,
  candidateHasNoNewFeedRegression,
  internalMetricWarning:
    candidate.internalMetricDeltas.wisdom > 0 &&
    candidate.internalMetricDeltas.entropy < 0 &&
    !candidateHasSemanticFloor,
  promotionEligible: candidateHasSemanticFloor && candidateHasNoNewFeedRegression,
};

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  baselineSemanticQuality: baseline.semanticQuality,
  candidateSemanticQuality: candidate.semanticQuality,
  baselineFeedRepetitionRatio: baseline.feedRepetitionRatio,
  candidateFeedRepetitionRatio: candidate.feedRepetitionRatio,
  baselineGenericPhraseTotal: baseline.genericPhraseTotal,
  candidateGenericPhraseTotal: candidate.genericPhraseTotal,
  candidateMetricDeltas: candidate.internalMetricDeltas,
  candidateHasSemanticFloor,
  candidateHasNoNewFeedRegression,
  internalMetricWarning: report.internalMetricWarning,
  promotionEligible: report.promotionEligible,
  report: outputPath,
}, null, 2));

if (!report.promotionEligible) process.exitCode = 1;
