import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { calculateInquiryYieldMetrics, createEmptyInquiryYieldStats } from "../src/cognition/InquiryYieldMetrics.js";

const selectorSource = await readFile(new URL("../src/cognition/AutonomousThoughtSelector.js", import.meta.url), "utf8");
let passed = 0;
function gate(name, check) {
  check();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

const empty = createEmptyInquiryYieldStats();
const emptyScore = calculateInquiryYieldMetrics(empty);

gate("new inquiry types start with zero observed outcomes", () => {
  assert.deepEqual(empty, { total: 0, verified: 0, revised: 0, disproven: 0, meanEvidenceGain: 0.5 });
});

gate("unobserved inquiry yield starts neutral under Laplace smoothing", () => {
  assert.equal(emptyScore.verificationRate, 0.5);
  assert.equal(emptyScore.revisionRate, 0);
  assert.equal(emptyScore.compositeYieldScore, 0.4);
});

gate("observed verified outcomes raise the yield score", () => {
  const verified = calculateInquiryYieldMetrics({ total: 1, verified: 1, revised: 0 });
  assert.ok(verified.compositeYieldScore > emptyScore.compositeYieldScore);
});

gate("observed disproven outcomes lower the yield score", () => {
  const disproven = calculateInquiryYieldMetrics({ total: 1, verified: 0, revised: 0, disproven: 1 });
  assert.ok(disproven.compositeYieldScore < emptyScore.compositeYieldScore);
});

gate("outcome counts are bounded and non-finite values cannot poison the score", () => {
  const sanitized = calculateInquiryYieldMetrics({ total: 2.8, verified: 99, revised: -5 });
  assert.deepEqual(sanitized, calculateInquiryYieldMetrics({ total: 2, verified: 2, revised: 0 }));
  const invalid = calculateInquiryYieldMetrics({ total: NaN, verified: Infinity, revised: -1 });
  assert.deepEqual(invalid, emptyScore);
});

gate("selector initializes empirical yield from an empty map", () => {
  assert.match(selectorSource, /this\.yieldByType\s*=\s*new Map\(\)/);
  assert.doesNotMatch(selectorSource, /\["(?:CAUSAL_TEST|EMPIRICAL_GROUNDING|DEDUCTIVE_ENTAILMENT)",\s*\{\s*total:\s*[1-9]/);
});

gate("verified and revised outcomes cannot exceed observed total", () => {
  const bounded = calculateInquiryYieldMetrics({ total: 2, verified: 2, revised: 2 });
  assert.equal(bounded.verificationRate, 0.75);
  assert.equal(bounded.revisionRate, 0);
});

gate("selector imports the production yield helper", () => {
  assert.match(selectorSource, /import\s*\{\s*createEmptyInquiryYieldStats,\s*calculateInquiryYieldMetrics\s*\}\s*from\s*["']\.\/InquiryYieldMetrics\.js["']/);
});

gate("recording first outcome uses the same neutral statistics factory", () => {
  assert.match(selectorSource, /if\s*\(!stat\)\s*\{\s*stat\s*=\s*createEmptyInquiryYieldStats\(\)/);
});

gate("selector applies the tested score helper and zero-count UCB fallback", () => {
  assert.match(selectorSource, /calculateInquiryYieldMetrics\(yieldStat\)/);
  assert.match(selectorSource, /\{\s*total:\s*0,\s*meanEvidenceGain:\s*0\.5\s*\}/);
});

process.stdout.write(`\n${passed}/10 inquiry-yield regression gates passed.\n`);
