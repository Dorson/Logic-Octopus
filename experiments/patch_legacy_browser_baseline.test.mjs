import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { normalizeHistoricalBrowserBaseline } from "./patch_legacy_browser_baseline.mjs";

const BROKEN = "const t = txt.trim().toLowerCase();";
const FIXED = "let t = txt.trim().toLowerCase();";

async function makeBaseline(rootName, content) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "legacy-vite-baseline-"));
  const root = path.join(temp, rootName);
  const source = path.join(root, "src", "engine", "ReasoningEngine.js");
  await mkdir(path.dirname(source), { recursive: true });
  await writeFile(source, content, "utf8");
  return { temp, root, source };
}

test("historical baseline shim changes only the const token that blocks Vite parsing", async () => {
  const input = ["function process(txt) {", "  " + BROKEN, "  if (resolvedIntent) {", "    t = txt.trim().toLowerCase();", "  }", "}", ""].join("\n");
  const fixture = await makeBaseline("baseline", input);
  try {
    const result = await normalizeHistoricalBrowserBaseline(fixture.root, "baseline");
    assert.equal(result.status, "patched");
    assert.equal(await readFile(fixture.source, "utf8"), input.replace(BROKEN, FIXED));
  } finally { await rm(fixture.temp, { recursive: true, force: true }); }
});

test("historical baseline shim is idempotent", async () => {
  const input = "function process(txt) {\n  " + FIXED + "\n  t = txt.trim().toLowerCase();\n}\n";
  const fixture = await makeBaseline("state-baseline", input);
  try {
    const result = await normalizeHistoricalBrowserBaseline(fixture.root, "state-baseline");
    assert.equal(result.status, "already-compatible");
    assert.equal(await readFile(fixture.source, "utf8"), input);
  } finally { await rm(fixture.temp, { recursive: true, force: true }); }
});

test("historical baseline shim refuses ambiguous, unrelated, or candidate checkouts", async () => {
  const duplicate = await makeBaseline("fact-baseline", BROKEN + "\n" + BROKEN + "\n");
  const unrelated = await makeBaseline("negative-baseline", "const value = 1;\n");
  try {
    await assert.rejects(normalizeHistoricalBrowserBaseline(duplicate.root, "fact-baseline"), /Expected exactly one historical/);
    await assert.rejects(normalizeHistoricalBrowserBaseline(unrelated.root, "negative-baseline"), /Expected exactly one historical/);
    await assert.rejects(normalizeHistoricalBrowserBaseline(duplicate.root, "candidate"), /Refusing unsupported baseline root/);
  } finally {
    await rm(duplicate.temp, { recursive: true, force: true });
    await rm(unrelated.temp, { recursive: true, force: true });
  }
});
