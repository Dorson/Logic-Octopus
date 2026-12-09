import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BoundedOutcomeDeduper } from "../src/cognition/BoundedOutcomeDeduper.js";

const selectorSource = await readFile(new URL("../src/cognition/AutonomousThoughtSelector.js", import.meta.url), "utf8");
const chainSource = await readFile(new URL("../src/engine/FocusedThoughtChainEngine.js", import.meta.url), "utf8");
let passed = 0;
function gate(name, check) {
  check();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

gate("same chain outcome ID is accepted only once", () => {
  const deduper = new BoundedOutcomeDeduper();
  assert.equal(deduper.isDuplicate("chain:1:4"), false);
  assert.equal(deduper.isDuplicate("chain:1:4"), true);
});

gate("distinct executions of the same inquiry remain independent", () => {
  const deduper = new BoundedOutcomeDeduper();
  assert.equal(deduper.isDuplicate("chain:1:4"), false);
  assert.equal(deduper.isDuplicate("chain:1:5"), false);
});

gate("empty or missing IDs preserve legacy caller behavior", () => {
  const deduper = new BoundedOutcomeDeduper();
  assert.equal(deduper.isDuplicate(undefined), false);
  assert.equal(deduper.isDuplicate(""), false);
  assert.equal(deduper.isDuplicate("   "), false);
});

gate("dedupe memory is bounded and evicts oldest IDs", () => {
  const deduper = new BoundedOutcomeDeduper(2);
  assert.equal(deduper.isDuplicate("a"), false);
  assert.equal(deduper.isDuplicate("b"), false);
  assert.equal(deduper.isDuplicate("c"), false);
  assert.equal(deduper.ids.size, 2);
  assert.equal(deduper.isDuplicate("a"), false);
});

gate("dedupe can be cleared on selector destruction", () => {
  const deduper = new BoundedOutcomeDeduper();
  deduper.isDuplicate("a");
  deduper.clear();
  assert.equal(deduper.ids.size, 0);
  assert.equal(deduper.isDuplicate("a"), false);
});

gate("selector rejects duplicate identified outcomes before state mutation", () => {
  assert.match(selectorSource, /this\.outcomeDeduper\.isDuplicate\(outcome\.outcomeId\)\) return false/);
  const guard = selectorSource.indexOf("this.outcomeDeduper.isDuplicate(outcome.outcomeId)");
  const mutation = selectorSource.indexOf("stat.total++", guard);
  assert.ok(guard >= 0 && mutation > guard);
});

gate("thought-chain producer supplies a unique per-execution outcome ID", () => {
  assert.match(chainSource, /let NEXT_THOUGHT_CHAIN_ENGINE_ID\s*=\s*1/);
  assert.match(chainSource, /this\.outcomeNamespaceId\s*=\s*NEXT_THOUGHT_CHAIN_ENGINE_ID\+\+/);
  assert.match(chainSource, /outcomeId:\s*`thought-chain:\$\{this\.outcomeNamespaceId\}:\$\{this\.totalChainsFormulated\}`/);
});

process.stdout.write(`\n${passed}/7 outcome-idempotency regression gates passed.\n`);
