import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createThoughtChainRunIdentity } from "../src/cognition/ThoughtChainRunIdentity.js";

const source = await readFile(new URL("../src/engine/FocusedThoughtChainEngine.js", import.meta.url), "utf8");
let passed = 0;
async function gate(name, check) {
  await check();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

await gate("run identity is immutable and bound to the reserved chain ID", () => {
  const identity = createThoughtChainRunIdentity(7, 3);
  assert.deepEqual(identity, { chainId: 3, outcomeId: "thought-chain:7:3" });
  assert.equal(Object.isFrozen(identity), true);
});

await gate("overlapping async runs retain the ID reserved before yielding", async () => {
  let sharedCounter = 0;
  async function simulateRun() {
    const chainId = ++sharedCounter;
    const runIdentity = createThoughtChainRunIdentity(11, chainId);
    await Promise.resolve();
    await Promise.resolve();
    return { chainId, runIdentity };
  }
  const [first, second] = await Promise.all([simulateRun(), simulateRun()]);
  assert.equal(first.chainId, 1);
  assert.equal(second.chainId, 2);
  assert.notEqual(first.runIdentity.outcomeId, second.runIdentity.outcomeId);
});

await gate("production method captures chain ID before its first await", () => {
  const start = source.indexOf("  async formulateThoughtChain(");
  const end = source.indexOf("  async stepContinuousThoughtLoop(", start);
  const method = source.slice(start, end);
  const capture = method.indexOf("const chainId = ++this.totalChainsFormulated;");
  const firstAwait = method.indexOf("await ");
  assert.ok(capture >= 0 && firstAwait > capture);
  assert.match(method, /createThoughtChainRunIdentity\(this\.outcomeNamespaceId, chainId\)/);
});

await gate("per-run code does not read shared counter after reservation", () => {
  const start = source.indexOf("  async formulateThoughtChain(");
  const end = source.indexOf("  async stepContinuousThoughtLoop(", start);
  const method = source.slice(start, end).replace("const chainId = ++this.totalChainsFormulated;", "");
  assert.doesNotMatch(method, /this\.totalChainsFormulated/);
});

await gate("byproduct recorder uses the captured chain identity", () => {
  const start = source.indexOf("  async applyByproductLearning(");
  const end = source.indexOf("  async formulateThoughtChain(", start);
  const method = source.slice(start, end);
  assert.match(method, /const chainId = Number\.isInteger\(options\.chainId\)/);
  assert.match(method, /outcomeId: options\.outcomeId \|\| `thought-chain:\$\{this\.outcomeNamespaceId\}:\$\{chainId\}`/);
  assert.match(method, /Chain #\$\{chainId\}/);
});

await gate("returned output parameters belong to the same run", () => {
  const start = source.indexOf("  async formulateThoughtChain(");
  const end = source.indexOf("  async stepContinuousThoughtLoop(", start);
  const method = source.slice(start, end);
  assert.match(method, /const outputParams = \{/);
  assert.match(method, /this\.lastOutputParams = outputParams/);
  assert.match(method, /outputParams,/);
  assert.doesNotMatch(method, /outputParams: this\.lastOutputParams/);
});

await gate("invalid chain identities are rejected", () => {
  assert.throws(() => createThoughtChainRunIdentity(1, 0), TypeError);
  assert.throws(() => createThoughtChainRunIdentity("", 1), TypeError);
});

process.stdout.write(`\n${passed}/7 chain-identity concurrency gates passed.\n`);
