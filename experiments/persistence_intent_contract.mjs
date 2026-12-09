import assert from "node:assert/strict";
import { IntentInterpreter } from "../src/engine/IntentInterpreter.js";

// Exact pre-fix trigger and selector from IntentInterpreter.interpret().
function legacyPersistenceTool(description) {
  const lower = String(description || "").toLowerCase();
  const wantsPersistence = /\\b(save|write|append|store)\\b/i.test(lower);
  if (!wantsPersistence) return null;
  return /\\b(write)\\b/i.test(lower) ? "fs_write" : "fs_append";
}

const registry = new Set(["web_search", "web_fetch", "text_summarize", "fs_write", "fs_append"]);
const cases = [
  { id: "save-research", prompt: "Research battery degradation, summarize the result, and save it to /memory/battery.txt", expected: "fs_write" },
  { id: "write-report", prompt: "Research battery degradation and write the report to /memory/battery.txt", expected: "fs_write" },
  { id: "store-summary", prompt: "Fetch the paper at https://example.com/paper, summarize it, and store the summary in /memory/paper.txt", expected: "fs_write" },
  { id: "explicit-append", prompt: "Research battery degradation and append the findings to /memory/battery.txt", expected: "fs_append" },
  { id: "append-topic-then-save", prompt: "Research append-only storage systems and save the comparison to /memory/storage.txt", expected: "fs_write" },
  { id: "append-topic-write", prompt: "Research append-only storage systems and write a comparison to /memory/storage.txt", expected: "fs_write" },
  { id: "case-insensitive-save", prompt: "Research this topic and SAVE the summary to /memory/summary.txt", expected: "fs_write" },
  { id: "last-persistence-verb", prompt: "Research files, append an interim note, then save the final report to /memory/final.txt", expected: "fs_write" },
  { id: "no-persistence", prompt: "Research battery degradation and summarize the findings", expected: null },
  { id: "append-as-topic-only", prompt: "Research append-only storage systems and summarize the findings", expected: null },
  { id: "append-as-explanation-only", prompt: "Research how to append logs safely and summarize the findings", expected: null },
  { id: "empty-input", prompt: "   ", expected: null },

  // Adversarial natural-language phrasing that the first implementation missed.
  { id: "please-save", prompt: "Research the topic and please save the summary to /memory/a.txt", expected: "fs_write" },
  { id: "could-you-save", prompt: "Research the topic; could you save the summary to /memory/a.txt?", expected: "fs_write" },
  { id: "please-store", prompt: "Research the topic. Please store the result in /memory/a.txt", expected: "fs_write" },
  { id: "make-sure-save", prompt: "Research the topic and make sure to save the answer to /memory/a.txt", expected: "fs_write" },
  { id: "also-save", prompt: "Research the topic and also save the summary to /memory/a.txt", expected: "fs_write" },
  { id: "please-append", prompt: "Research the topic and please append the result to /memory/a.txt", expected: "fs_append" },
  { id: "could-you-append", prompt: "Research the topic; could you append the result to /memory/a.txt?", expected: "fs_append" },
  { id: "no-save", prompt: "Research the topic, but do not save the result", expected: null },
  { id: "no-store", prompt: "Research the topic and do not store the result", expected: null },
  { id: "without-append", prompt: "Research the topic without appending anything", expected: null },
  { id: "topic-mentions-save", prompt: "Research the phrase \\"please save\\" in prompt injection attacks and summarize", expected: null },
  { id: "append-topic-plus-please-save", prompt: "Research append-only log systems; please save the comparison to /memory/a.txt", expected: "fs_write" },
  { id: "earlier-append-later-store", prompt: "Research append APIs, then please store the summary to /memory/a.txt", expected: "fs_write" },
  { id: "please-prefix-only", prompt: "Please research topic and save summary to /memory/a.txt", expected: "fs_write" }
];

let baselineCorrect = 0;
let candidateCorrect = 0;
const observations = cases.map(testCase => {
  const baseline = legacyPersistenceTool(testCase.prompt);
  const intent = IntentInterpreter.interpret(testCase.prompt, registry);
  const persistenceSteps = (intent?.steps || []).filter(step => step.tool === "fs_write" || step.tool === "fs_append");
  const actual = persistenceSteps.length === 1 ? persistenceSteps[0].tool : null;
  const baselinePass = baseline === testCase.expected;
  const candidatePass = actual === testCase.expected;
  baselineCorrect += Number(baselinePass);
  candidateCorrect += Number(candidatePass);
  return { ...testCase, baseline, actual, baselinePass, candidatePass };
});

const report = {
  scope: "Production IntentInterpreter.interpret() integration contract. Pure deterministic tests; not a full browser/build run.",
  baselineCorrect,
  candidateCorrect,
  total: cases.length,
  observations
};
console.log(JSON.stringify(report, null, 2));
assert.ok(baselineCorrect < cases.length, "fixture must reproduce pre-fix defects");
assert.equal(candidateCorrect, cases.length, "production interpreter must pass every persistence contract case");
