import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ALLOWED_BASELINE_ROOTS = new Set(["baseline", "fact-baseline", "state-baseline", "negative-baseline", "missing-baseline"]);
const TARGET_FILE = path.join("src", "engine", "ReasoningEngine.js");
const BROKEN_DECLARATION = "const t = txt.trim().toLowerCase();";
const COMPATIBLE_DECLARATION = "let t = txt.trim().toLowerCase();";

/**
 * Make a historical browser-test checkout parsable by current Vite/esbuild.
 * Older pinned controls declared t as const but reassign it later in the same
 * function. This one-token repair restores intended behavior without altering
 * the QA/fact logic under test. Never call this against candidate or main.
 */
export async function normalizeHistoricalBrowserBaseline(rootPath, rootName) {
  if (!ALLOWED_BASELINE_ROOTS.has(rootName)) throw new Error("Refusing unsupported baseline root: " + rootName);
  const absoluteRoot = path.resolve(rootPath);
  if (path.basename(absoluteRoot) !== rootName) throw new Error("Baseline root name mismatch for " + absoluteRoot);
  const sourcePath = path.join(absoluteRoot, TARGET_FILE);
  const original = await readFile(sourcePath, "utf8");
  const brokenCount = original.split(BROKEN_DECLARATION).length - 1;
  const compatibleCount = original.split(COMPATIBLE_DECLARATION).length - 1;
  if (brokenCount === 0 && compatibleCount === 1) return { root: rootName, status: "already-compatible", file: TARGET_FILE };
  if (brokenCount !== 1 || compatibleCount !== 0) {
    throw new Error("Expected exactly one historical const declaration and no let declaration in " + rootName + "; found broken=" + brokenCount + ", compatible=" + compatibleCount + ".");
  }
  const updated = original.replace(BROKEN_DECLARATION, COMPATIBLE_DECLARATION);
  if (updated.replace(COMPATIBLE_DECLARATION, BROKEN_DECLARATION) !== original) throw new Error("Unexpected source mutation while normalizing " + rootName + ".");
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
