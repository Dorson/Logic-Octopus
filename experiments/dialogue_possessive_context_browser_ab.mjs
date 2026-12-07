import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const cases = [
  ["quantum flux", "What about its costs?"],
  ["causal memory", "What about its boundaries?"],
  ["holographic reasoning", "How do its assumptions change?"],
  ["distributed nodes", "What about their outputs?"],
  ["semantic topologies", "What about their limits?"],
  ["agent autonomy", "Why do its constraints matter?"],
  ["context routing", "What about its reliability?"]
];
const reportPath = process.env.DIALOGUE_CONTEXT_REPORT ||
  "artifacts/dialogue-context/possessive-continuation-browser-ab.json";

async function probeBuild(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });

  const results = [];
  for (let sample = 0; sample < cases.length; sample++) {
    const result = await page.evaluate(async ({ concept, followUp }) => {
      const { DialogueManager } = await import("/src/cognition/DialogueManager.js");
      const grammarEngine = {
        analyze(text) {
          const definition = text.match(/^what is (.+?)\??$/i);
          if (definition) {
            return { structure: { object: definition[1].trim(), action: "is" } };
          }
          if (/\b(costs|boundaries|assumptions|outputs|limits|constraints|reliability)\b/i.test(text)) {
            const object = text.match(/\b(costs|boundaries|assumptions|outputs|limits|constraints|reliability)\b/i)?.[1];
            return { structure: { object, action: "concerns" } };
          }
          return { structure: {} };
        }
      };
      const dialogue = new DialogueManager({ grammarEngine });
      try {
        dialogue.recordTurn("USER", `What is ${concept}?`);
        const topicBefore = dialogue.slots.get("topic") || dialogue.slots.get("concept") || null;
        const continuationBefore = dialogue.isContinuation(followUp);

        // Match AgentCore's sequence: record the incoming turn first, then resolve it.
        dialogue.recordTurn("USER", followUp);
        const topicAfter = dialogue.slots.get("topic") || dialogue.slots.get("concept") || null;
        const resolved = dialogue.getComprehensiveGoal(followUp);

        return {
          topicBefore,
          continuationBefore,
          topicAfter,
          resolved,
          keepsAntecedent: String(resolved).toLowerCase().includes(concept.toLowerCase()),
          introducesWrongCostsAntecedent: /\b(?:costs|boundaries|assumptions|outputs|limits|constraints|reliability)'s\b/i.test(resolved),
          stillContainsUnresolvedPossessive: /\b(?:its|their)\b/i.test(resolved)
        };
      } finally {
        dialogue.destroy();
      }
    }, { concept: cases[sample][0], followUp: cases[sample][1] });

    results.push({ sample, concept: cases[sample][0], followUp: cases[sample][1], ...result });
  }

  await page.close();
  return { build, results, pageErrors };
}

function summarize(result) {
  return {
    samples: result.results.length,
    continuationsRecognized: result.results.filter(x => x.continuationBefore).length,
    antecedentPreservedAfterSlotExtraction: result.results.filter(x => x.keepsAntecedent && !x.introducesWrongCostsAntecedent).length,
    wrongFollowUpTopicChosen: result.results.filter(x => x.introducesWrongCostsAntecedent).length,
    unresolvedPossessives: result.results.filter(x => x.stillContainsUnresolvedPossessive).length,
    pageErrors: result.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = await probeBuild(browser, "baseline", baselineUrl);
  const candidate = await probeBuild(browser, "candidate", candidateUrl);
  const baselineSummary = summarize(baseline);
  const candidateSummary = summarize(candidate);

  const gates = {
    baselineReproducesPossessiveContextLoss:
      baselineSummary.antecedentPreservedAfterSlotExtraction < cases.length,
    candidatePreservesEveryAntecedent:
      candidateSummary.antecedentPreservedAfterSlotExtraction === cases.length &&
      candidateSummary.continuationsRecognized === cases.length &&
      candidateSummary.wrongFollowUpTopicChosen === 0 &&
      candidateSummary.unresolvedPossessives === 0,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };

  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium A/B of DialogueManager.recordTurn(), isContinuation(), and getComprehensiveGoal(). Each sample records an explicit topic, then a short follow-up using its/their possessive references. A deterministic grammar adapter emits the follow-up's object as a new candidate slot, reproducing the conditions under which context can be lost. Seven topics are tested independently per build.",
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: Object.values(gates).every(Boolean),
    raw: { baseline: baseline.results, candidate: candidate.results }
  };

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: baselineSummary,
    candidate: candidateSummary,
    gates,
    promotionEligible: report.promotionEligible,
    report: reportPath
  }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  console.error("[dialogue-context-ab] fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
