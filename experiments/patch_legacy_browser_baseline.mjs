import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ALLOWED_BASELINE_ROOTS = new Set(["baseline", "fact-baseline", "state-baseline", "negative-baseline", "missing-baseline"]);
const TARGET_FILE = path.join("src", "engine", "ReasoningEngine.js");
const BROKEN_DECLARATION = "const t = txt.trim().toLowerCase();";
const COMPATIBLE_DECLARATION = "let t = txt.trim().toLowerCase();";
const CONTEXT_GUARD = "if (!context) {";
const REASSIGNMENT = "t = txt.trim().toLowerCase();";

/**
 * Make a historical browser-test checkout parsable by current Vite/esbuild.
 * Only the t binding immediately preceding the _processInternal context guard
 * is eligible: that same function reassigns t during deictic intent resolution.
 * Other local t declarations in ReasoningEngine.js are intentionally untouched.
 * Never call this against candidate or production/main.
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
  const reassignmentLocations = [];
  let lineOffset = 0;
  for (const line of original.split("\n")) {
    if (lineOffset >= guardIndex && line.trim() === REASSIGNMENT) {
      reassignmentLocations.push(lineOffset + line.indexOf(REASSIGNMENT));
    }
    lineOffset += line.length + 1;
  }
  if (reassignmentLocations.length !== 1) {
    throw new Error("Expected exactly one bare post-context reassignment of t in " + rootName + "; found " + reassignmentLocations.length + ".");
  }
  const reassignmentIndex = reassignmentLocations[0];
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
  const afterGuard = original.slice(guardIndex, reassignmentIndex);
  if (!afterGuard.includes("resolvedIntent")) throw new Error("Expected the deictic reassignment block was not found in " + rootName + ".");
  if (target.value === COMPATIBLE_DECLARATION) return { root: rootName, status: "already-compatible", file: TARGET_FILE };
  if (target.value !== BROKEN_DECLARATION) throw new Error("Unexpected t declaration before context guard in " + rootName + ".");
  const updated = original.slice(0, target.index) + COMPATIBLE_DECLARATION + original.slice(target.index + target.value.length);
  await writeFile(sourcePath, updated, "utf8");
  return { root: rootName, status: "patched", file: TARGET_FILE };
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
