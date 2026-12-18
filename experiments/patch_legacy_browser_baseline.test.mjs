import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { normalizeHistoricalBrowserBaseline } from "./patch_legacy_browser_baseline.mjs";

const BROKEN = "const t = txt.trim().toLowerCase();";
const FIXED = "let t = txt.trim().toLowerCase();";
const GUARD = "if (!context) {";
const REASSIGN = "t = txt.trim().toLowerCase();";
const THROW = 'throw new TypeError("Assignment to constant variable.");';

async function makeBaseline(rootName, content) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "legacy-vite-baseline-"));
  const root = path.join(temp, rootName);
  const source = path.join(root, "src", "engine", "ReasoningEngine.js");
  await mkdir(path.dirname(source), { recursive: true });
  await writeFile(source, content, "utf8");
  return { temp, root, source };
}

test("shim repairs only the historical binding and preserves its runtime TypeError", async () => {
  const input = [
    "function unrelated(txt) { " + BROKEN + " }",
    "function process(txt) {",
    "  " + BROKEN,
    "  " + GUARD,
    "    let resolvedIntent = null;",
    "    context = { depth: 0 };",
    "  }",
    "  " + REASSIGN,
    "}",
    "function another(txt) { " + BROKEN + " }",
    ""
  ].join("\n");
  const expected = input
    .replace("function process(txt) {\n  " + BROKEN, "function process(txt) {\n  " + FIXED)
    .replace("  " + REASSIGN + "\n}", "  " + THROW + "\n}");
  const fixture = await makeBaseline("baseline", input);
  try {
    const result = await normalizeHistoricalBrowserBaseline(fixture.root, "baseline");
    assert.equal(result.status, "patched-preserving-runtime-error");
    const actual = await readFile(fixture.source, "utf8");
    assert.equal(actual, expected);
    assert.ok(actual.includes("function unrelated(txt) { " + BROKEN + " }"));
    assert.ok(actual.includes("function another(txt) { " + BROKEN + " }"));
    assert.ok(actual.includes(THROW));
    assert.ok(!actual.includes("  " + REASSIGN + "\n}"));
  } finally { await rm(fixture.temp, { recursive: true, force: true }); }
});

test("shim is idempotent when binding and explicit historical error are already normalized", async () => {
  const input = ["function process(txt) {", "  " + FIXED, "  " + GUARD, "    let resolvedIntent = null;", "  }", "  " + THROW, "}", ""].join("\n");
  const fixture = await makeBaseline("state-baseline", input);
  try {
    const result = await normalizeHistoricalBrowserBaseline(fixture.root, "state-baseline");
    assert.equal(result.status, "already-compatible");
    assert.equal(await readFile(fixture.source, "utf8"), input);
  } finally { await rm(fixture.temp, { recursive: true, force: true }); }
});

test("shim refuses a missing or ambiguous target context and unsupported roots", async () => {
  const missing = await makeBaseline("fact-baseline", BROKEN + "\n");
  const ambiguous = await makeBaseline("negative-baseline", [BROKEN, GUARD, REASSIGN, GUARD, REASSIGN].join("\n"));
  try {
    await assert.rejects(normalizeHistoricalBrowserBaseline(missing.root, "fact-baseline"), /context guard/);
    await assert.rejects(normalizeHistoricalBrowserBaseline(ambiguous.root, "negative-baseline"), /exactly one _processInternal context guard/);
    await assert.rejects(normalizeHistoricalBrowserBaseline(missing.root, "candidate"), /Refusing unsupported baseline root/);
  } finally {
    await rm(missing.temp, { recursive: true, force: true });
    await rm(ambiguous.temp, { recursive: true, force: true });
  }
});
