import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ALLOWED_BASELINE_ROOTS = new Set(["baseline", "fact-baseline", "state-baseline", "negative-baseline", "missing-baseline"]);
const TARGET_FILE = path.join("src", "engine", "ReasoningEngine.js");
const BROKEN_DECLARATION = "const t = txt.trim().toLowerCase();";
const COMPATIBLE_DECLARATION = "let t = txt.trim().toLowerCase();";
const CONTEXT_GUARD = "if (!context) {";
const ORIGINAL_REASSIGNMENT = "t = txt.trim().toLowerCase();";
const COMPATIBLE_REASSIGNMENT = 'throw new TypeError("Assignment to constant variable.");';

/**
 * Make the historical checkout parsable without changing its tested behavior.
 * The old const assignment is a real runtime failure on the deictic path.
 * Change the binding to let only so esbuild can parse the file, and replace
 * that exact reassignment with an equivalent explicit TypeError.
 */
export async function normalizeHistoricalBrowserBaseline(rootPath, rootName) {
  if (!ALLOWED_BASELINE_ROOTS.has(rootName)) throw new Error("Refusing unsupported baseline root: " + rootName);
  const absoluteRoot = path.resolve(rootPath);
  if (path.basename(absoluteRoot) !== rootName) throw new Error("Baseline root name mismatch for " + absoluteRoot);
  const sourcePath = path.join(absoluteRoot, TARGET_FILE);
  const original = await readFile(sourcePath, "utf8");
  const guardIndex = original.indexOf(CONTEXT_GUARD);
  if (guardIndex < 0 || original.indexOf(CONTEXT_GUARD, guardIndex + CONTEXT_GUARD.length) >= 0) {
    throw new Error("Expected exactly one _processInternal context guard in " + rootName + ".");
  }

  const statements = [];
  let lineOffset = 0;
  for (const line of original.split("\n")) {
    const value = line.trim();
    if (lineOffset >= guardIndex && [ORIGINAL_REASSIGNMENT, COMPATIBLE_REASSIGNMENT].includes(value)) {
      statements.push({ index: lineOffset + line.indexOf(value), value });
    }
    lineOffset += line.length + 1;
  }
  if (statements.length !== 1 || !original.slice(guardIndex, statements[0]?.index || guardIndex).includes("resolvedIntent")) {
    throw new Error("Expected exactly one deictic reassignment/compatibility throw after the context guard in " + rootName + ".");
  }

  const declarations = [];
  for (const declaration of [BROKEN_DECLARATION, COMPATIBLE_DECLARATION]) {
    let offset = 0;
    while (true) {
      const index = original.indexOf(declaration, offset);
      if (index < 0) break;
      if (index < guardIndex) declarations.push({ index, value: declaration });
      offset = index + declaration.length;
    }
  }
  declarations.sort((a, b) => a.index - b.index);
  const target = declarations[declarations.length - 1];
  if (!target) throw new Error("No t declaration precedes the _processInternal context guard in " + rootName + ".");

  if (target.value === COMPATIBLE_DECLARATION && statements[0].value === COMPATIBLE_REASSIGNMENT) {
    return { root: rootName, status: "already-compatible", file: TARGET_FILE };
  }
  if (target.value !== BROKEN_DECLARATION || statements[0].value !== ORIGINAL_REASSIGNMENT) {
    throw new Error("Historical binding and reassignment must appear as the original const/assignment pair in " + rootName + ".");
  }

  let updated = original.slice(0, target.index) + COMPATIBLE_DECLARATION + original.slice(target.index + target.value.length);
  const assignmentOffset = statements[0].index + COMPATIBLE_DECLARATION.length - target.value.length;
  updated = updated.slice(0, assignmentOffset) + COMPATIBLE_REASSIGNMENT + updated.slice(assignmentOffset + ORIGINAL_REASSIGNMENT.length);
  await writeFile(sourcePath, updated, "utf8");
  return { root: rootName, status: "patched-preserving-runtime-error", file: TARGET_FILE };
}

async function main() {
  const roots = process.argv.slice(2);
  if (roots.length === 0) throw new Error("Provide one or more checked-out historical baseline directory names.");
  for (const rootName of roots) {
    const result = await normalizeHistoricalBrowserBaseline(path.resolve(process.cwd(), rootName), rootName);
    console.log("[legacy-browser-baseline] " + result.root + ": " + result.status + " (" + result.file + ")");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error("[legacy-browser-baseline] fatal:", error?.stack || error);
    process.exitCode = 1;
  });
}
