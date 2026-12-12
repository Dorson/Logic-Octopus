#!/usr/bin/env node
/**
 * Verify that pinned browser A/B checkouts have identical dependency contracts
 * and lockfiles. Scripts and descriptive package metadata may differ without
 * affecting the installed dependency tree.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const CONTRACT_FIELDS = Object.freeze([
  "type",
  "packageManager",
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "engines",
  "workspaces",
  "overrides",
  "resolutions",
  "bundledDependencies"
]);

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map(key => [key, canonicalize(value[key])])
    );
  }
  return value;
}

export function dependencyManifestContract(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new TypeError("package.json must contain a JSON object");
  }
  const contract = {};
  for (const field of CONTRACT_FIELDS) {
    if (Object.hasOwn(manifest, field)) contract[field] = manifest[field];
  }
  return canonicalize(contract);
}

export function dependencyContractsEqual(left, right) {
  return JSON.stringify(dependencyManifestContract(left)) ===
    JSON.stringify(dependencyManifestContract(right));
}

async function readJson(filePath) {
  const raw = await readFile(filePath, "utf8");
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error("Invalid JSON in " + filePath + ": " + error.message);
  }
}

async function sha256(filePath) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

export async function assertDependencyParity(candidateRoot, baselineRoots) {
  if (!Array.isArray(baselineRoots) || baselineRoots.length === 0) {
    throw new TypeError("At least one baseline root is required");
  }

  const candidatePackagePath = path.join(candidateRoot, "package.json");
  const candidateLockPath = path.join(candidateRoot, "package-lock.json");
  const candidateManifest = await readJson(candidatePackagePath);
  const candidateContract = dependencyManifestContract(candidateManifest);
  const candidateContractText = JSON.stringify(candidateContract);
  const candidateLockHash = await sha256(candidateLockPath);

  for (const root of baselineRoots) {
    const packagePath = path.join(root, "package.json");
    const lockPath = path.join(root, "package-lock.json");
    const manifest = await readJson(packagePath);
    const contractText = JSON.stringify(dependencyManifestContract(manifest));
    if (contractText !== candidateContractText) {
      throw new Error("Pinned dependency contract differs: " + root);
    }
    const lockHash = await sha256(lockPath);
    if (lockHash !== candidateLockHash) {
      throw new Error("Pinned package-lock.json differs: " + root);
    }
  }

  return {
    status: "PASS",
    candidateRoot,
    baselineCount: baselineRoots.length,
    comparedFields: [...CONTRACT_FIELDS],
    lockfileSha256: candidateLockHash
  };
}

async function main() {
  const [candidateRoot, ...baselineRoots] = process.argv.slice(2);
  if (!candidateRoot || baselineRoots.length === 0) {
    throw new Error(
      "Usage: node verify_dependency_manifest_parity.mjs <candidate-root> <baseline-root> [baseline-root ...]"
    );
  }
  const report = await assertDependencyParity(candidateRoot, baselineRoots);
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error("[dependency-manifest-parity] " + (error?.stack || error?.message || String(error)));
    process.exitCode = 1;
  });
}
