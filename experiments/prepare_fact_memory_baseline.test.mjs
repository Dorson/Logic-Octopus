import test from "node:test";
import assert from "node:assert/strict";
import { prepareFactMemoryBaselineSource } from "./prepare_fact_memory_baseline.mjs";

const source = [
  "function processText(txt) {",
  "    const t = txt.trim().toLowerCase();",
  "    if (resolvedIntent) {",
  "          t = txt.trim().toLowerCase();",
  "    }",
  "  }",
  "  async function handleQuery(txt) {",
  "    const t = txt.trim().toLowerCase();",
  "    return t;",
  "  }",
].join("\n");

test("baseline preparation changes only the reassigned first local t declaration", () => {
  const result = prepareFactMemoryBaselineSource(source);
  assert.equal(result.changed, true);
  assert.equal((result.source.match(/let t = txt\.trim\(\)\.toLowerCase\(\);/g) || []).length, 1);
  assert.equal((result.source.match(/const t = txt\.trim\(\)\.toLowerCase\(\);/g) || []).length, 1);
  assert.match(result.source, /let t = txt\.trim\(\)\.toLowerCase\(\);[\s\S]*?t = txt\.trim\(\)\.toLowerCase\(\);/);
});

test("baseline preparation is idempotent", () => {
  const once = prepareFactMemoryBaselineSource(source);
  const twice = prepareFactMemoryBaselineSource(once.source);
  assert.equal(twice.changed, false);
  assert.equal(twice.source, once.source);
});

test("baseline preparation refuses an unexpected source shape", () => {
  assert.throws(
    () => prepareFactMemoryBaselineSource("function unrelated() { const t = 1; return t; }"),
    /known ReasoningEngine compatibility shape|no reassignment follows/,
  );
});
