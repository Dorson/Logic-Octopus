import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/cognition/ThoughtLogger.js", import.meta.url), "utf8");
let passed = 0;
function gate(name, check) {
  check();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

gate("lexical entropy no longer claims cognitive convergence or divergence", () => {
  assert.doesNotMatch(source, /deep convergent focusing|divergent exploratory expansion/i);
  assert.match(source, /higher lexical topic diversity/);
  assert.match(source, /lower lexical topic diversity/);
});

gate("trend sentence disclaims unsupported progress and memory inferences", () => {
  assert.doesNotMatch(source, /self-directed cognitive progress|zero memory bloat/i);
  assert.match(source, /does not establish reasoning quality, verified learning, cognitive progress, or memory usage/);
});

gate("trend report exposes measurement scope and assessment limits", () => {
  assert.equal((source.match(/measurementScope: "LEXICAL_TOPIC_DISTRIBUTION_ONLY"/g) || []).length, 2);
  assert.equal((source.match(/cognitiveProgressAssessed: false/g) || []).length, 2);
  assert.equal((source.match(/memoryBloatAssessed: false/g) || []).length, 2);
});

gate("empty log does not claim an initialized cognitive state", () => {
  assert.match(source, /No cognitive-progress or memory-bloat assessment is possible without logged thoughts/);
  assert.doesNotMatch(source, /Cognitive state is uninitialized/);
});

gate("non-entropy fallbacks describe logged terms, not mental states", () => {
  assert.match(source, /no topic acceleration detected/);
  assert.match(source, /no dominant topic terms/);
  assert.doesNotMatch(source, /steady cognitive state|general reasoning/);
});

process.stdout.write(`\n${passed}/5 thought-trend reporting regression gates passed.\n`);
