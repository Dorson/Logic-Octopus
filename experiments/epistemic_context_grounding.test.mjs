import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sourceUrl = new URL("../src/engine/FocusedThoughtChainEngine.js", import.meta.url);
const source = await readFile(sourceUrl, "utf8");
const start = source.indexOf("async forageUnknowns(");
const end = source.indexOf("\n  /**\n   * Step 3:", start);
assert.ok(start >= 0 && end > start, "forageUnknowns method must exist");
const forageMethod = source.slice(start, end);

test("prompt mention alone is not an epistemic grounding source", () => {
  assert.doesNotMatch(forageMethod, /source\s*=\s*["']input_context["']/);
  assert.doesNotMatch(forageMethod, /Contextually referenced in active inquiry/);
  assert.match(forageMethod, /VFS\.read\(/, "independent VFS grounding remains available");
  assert.match(forageMethod, /grounded_encyclopedic/, "curated grounding remains available");
  assert.match(forageMethod, /graph_neighbors/, "graph-derived grounding remains available");
  assert.match(forageMethod, /wikipedia_open_search/, "external lookup remains available");
});

test("only an independently found definition can enter the graph-ingestion branch", () => {
  const resolvedBranch = forageMethod.indexOf("if (foundDefinition) {");
  const graphInsert = forageMethod.indexOf("this.agent?.graph?.add(cleanWord, 0.65)");
  assert.ok(resolvedBranch >= 0, "resolution branch must exist");
  assert.ok(graphInsert > resolvedBranch, "graph insertion must remain inside resolved branch");
  assert.doesNotMatch(forageMethod.slice(0, resolvedBranch), /foundDefinition\s*=\s*.*contextText/i);
});
