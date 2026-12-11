import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { EpistemicEvidenceLedger } from "../src/cognition/EpistemicEvidenceLedger.js";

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


test("source URL preflight rejects literal non-public IPv6 destinations", () => {
  const ledger = new EpistemicEvidenceLedger(null);
  try {
    const rejected = [
      "http://[::]/",
      "http://[::1]/",
      "http://[::ffff:7f00:1]/",
      "http://[::ffff:a00:1]/",
      "http://[fc00::1]/",
      "http://[fd12:3456::1]/",
      "http://[fe80::1]/",
      "http://[fe90::1]/",
      "http://[ff02::1]/",
      "http://[2001:db8::1]/",
      "http://[2001:0::1]/",
      "http://[2002:7f00:1::1]/",
      "http://[3f00::1]/",
      "http://[3f80::1]/",
      "http://[3fff::1]/",
      "http://[3fff:000f:ffff::1]/"
    ];
    for (const url of rejected) {
      assert.equal(ledger.isAdmissibleSourceUrl(url), false, `Expected private/reserved URL to be rejected: ${url}`);
    }

    assert.equal(ledger.isAdmissibleSourceUrl("https://[2001:4860:4860::8888]/"), true);
    assert.equal(ledger.isAdmissibleSourceUrl("https://[3eff::1]/"), true, "3f00::/9 boundary must not overreach into preceding global-unicast space");
    assert.equal(ledger.isAdmissibleSourceUrl("https://8.8.8.8/"), true);
  } finally {
    ledger.destroy();
  }
});
