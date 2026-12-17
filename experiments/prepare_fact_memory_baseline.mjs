import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const declaration = "    const t = txt.trim().toLowerCase();";
const mutableDeclaration = "    let t = txt.trim().toLowerCase();";
const reassignment = "          t = txt.trim().toLowerCase();";

/**
 * Make the pinned pre-fact-memory control buildable without changing the
 * behavior under test. The first local t is reassigned by the existing
 * deictic-resolution branch; a later const t belongs to another function
 * and must remain const.
 */
export function prepareFactMemoryBaselineSource(source) {
  if (typeof source !== "string") {
    throw new TypeError("ReasoningEngine source must be a string");
  }

  const firstConst = source.indexOf(declaration);
  const firstLet = source.indexOf(mutableDeclaration);

  // Idempotent case: the first function already has let, and its reassignment
  // occurs before the later, independent const declaration.
  if (firstLet >= 0 && (firstConst < 0 || firstLet < firstConst)) {
    const assignIndex = source.indexOf(reassignment, firstLet + mutableDeclaration.length);
    if (assignIndex >= 0 && (firstConst < 0 || assignIndex < firstConst)) {
      return { source, changed: false };
    }
  }

  if (firstConst < 0) {
    throw new Error("Pinned fact-memory baseline did not match the known ReasoningEngine compatibility shape");
  }

  const assignIndex = source.indexOf(reassignment, firstConst + declaration.length);
  const nextConst = source.indexOf(declaration, firstConst + declaration.length);
  if (assignIndex < 0 || (nextConst >= 0 && assignIndex > nextConst)) {
    throw new Error("Refusing to alter baseline: no reassignment follows the first local t declaration");
  }

  const patched =
    source.slice(0, firstConst) +
    mutableDeclaration +
    source.slice(firstConst + declaration.length);

  return { source: patched, changed: true };
}

async function main() {
  const baselineRoot = path.resolve(process.argv[2] || "fact-baseline");
  const sourcePath = path.join(baselineRoot, "src", "engine", "ReasoningEngine.js");
  const original = await fs.readFile(sourcePath, "utf8");
  const result = prepareFactMemoryBaselineSource(original);
  if (result.changed) {
    await fs.writeFile(sourcePath, result.source, "utf8");
    console.log("Applied compile-only compatibility fix to the first reassigned local t in fact-baseline.");
  } else {
    console.log("Fact-memory baseline compatibility fix already present.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error("[Fact-memory baseline preparation] Failed:", error);
    process.exitCode = 1;
  });
}
