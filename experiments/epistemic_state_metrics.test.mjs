import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { calculateEpistemicStateMetrics } from "../src/cognition/EpistemicStateMetrics.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const cognitionManagerPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(here, "../src/agent/CognitionManager.js");
const cognitionManager = await readFile(cognitionManagerPath, "utf8");

let passed = 0;
function gate(name, check) {
  check();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

const lowUncertainty = {
  coherence: 0.9,
  stress: 0.05,
  activeEntropies: [0.12, 0.18, 0.15],
  previousEntropy: 0.8
};
const highUncertainty = {
  coherence: 0.9,
  stress: 0.05,
  activeEntropies: [0.92, 0.96, 0.94],
  previousEntropy: 0.2
};

const lowResult = calculateEpistemicStateMetrics(lowUncertainty);
const highResult = calculateEpistemicStateMetrics(highUncertainty);

gate("measured low uncertainty lowers a previously high entropy", () => {
  assert.ok(lowResult.entropy < lowUncertainty.previousEntropy);
});

gate("measured high uncertainty can raise a previously low entropy", () => {
  assert.ok(highResult.entropy > highUncertainty.previousEntropy);
});

gate("entropy remains inside normalized bounds", () => {
  assert.ok(lowResult.entropy >= 0.02 && lowResult.entropy <= 1);
  assert.ok(highResult.entropy >= 0.02 && highResult.entropy <= 1);
});

gate("same measured state is deterministic", () => {
  assert.deepEqual(
    calculateEpistemicStateMetrics(highUncertainty),
    calculateEpistemicStateMetrics(highUncertainty)
  );
});

gate("legacy lifetime counters cannot change current metrics", () => {
  assert.deepEqual(
    calculateEpistemicStateMetrics({
      ...highUncertainty,
      wisdomScore: 1000000,
      totalParadoxesResolved: 1000000
    }),
    highResult
  );
});

gate("missing measurements fall back to structural disorder without NaN", () => {
  const result = calculateEpistemicStateMetrics({ coherence: 0.5, stress: 0.2, previousEntropy: 0.4 });
  for (const value of Object.values(result)) assert.ok(Number.isFinite(value));
});

gate("invalid measurements are ignored and inputs are bounded", () => {
  const result = calculateEpistemicStateMetrics({
    coherence: 2,
    stress: -4,
    activeEntropies: [NaN, Infinity, -3, 5],
    previousEntropy: NaN
  });
  assert.deepEqual(result, calculateEpistemicStateMetrics({
    coherence: 2,
    stress: 0,
    activeEntropies: [0, 1],
    previousEntropy: 0.5
  }));
});

gate("CognitionManager uses the measured-state helper", () => {
  assert.match(cognitionManager, /import\s*\{\s*calculateEpistemicStateMetrics\s*\}\s*from\s*["']\.\.\/cognition\/EpistemicStateMetrics\.js["']/);
  assert.match(cognitionManager, /const\s+epistemicMetrics\s*=\s*calculateEpistemicStateMetrics\(/);
  assert.match(cognitionManager, /a\.entropy\s*=\s*epistemicMetrics\.entropy/);
});

gate("lifetime wisdom and paradox counters do not steer current metrics", () => {
  const start = cognitionManager.indexOf("  metaReasoning() {");
  assert.notEqual(start, -1, "metaReasoning method found");
  const end = cognitionManager.indexOf("// FLYWHEEL INTEGRATION", start);
  assert.notEqual(end, -1, "entropy block end found");
  const entropyBlock = cognitionManager.slice(start, end);
  assert.doesNotMatch(entropyBlock, /wisdomScore|totalParadoxesResolved|wisdomCompaction|wisdomDeltaGain/);
  assert.doesNotMatch(entropyBlock, /a\.coherence\s*=/);
});

process.stdout.write(`\n${passed}/9 epistemic-state regression gates passed.\n`);
