#!/usr/bin/env node
/**
 * Verify the actual Vite production output is deployable below a GitHub Pages
 * repository subpath.
 *
 * Run with: npm run build
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distRoot = path.join(projectRoot, "dist");
const failures = [];
const checks = [];

function check(label, condition, detail = "") {
  checks.push({ label, passed: Boolean(condition) });
  if (!condition) failures.push(detail || label);
}

function existsInDist(relativePath) {
  const clean = decodeURIComponent(relativePath.split(/[?#]/, 1)[0]).replace(/^\.\//, "");
  const full = path.resolve(distRoot, clean);
  return full.startsWith(distRoot + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile();
}

function readDist(relativePath) {
  const full = path.join(distRoot, relativePath);
  if (!fs.existsSync(full)) {
    failures.push(`Missing Vite output: dist/${relativePath}`);
    return "";
  }
  return fs.readFileSync(full, "utf8");
}

if (!fs.existsSync(distRoot)) {
  console.error("Missing dist/. Run npm run build first.");
  process.exit(1);
}

const html = readDist("index.html");
const worker = readDist("sw.js");
const publicManifestText = fs.existsSync(path.join(projectRoot, "public/manifest.json")) ? fs.readFileSync(path.join(projectRoot, "public/manifest.json"), "utf8") : "";
const manifestText = readDist("manifest.json");
let manifest = null;
try {
  manifest = JSON.parse(manifestText);
} catch (error) {
  failures.push(`dist/manifest.json is invalid JSON: ${error.message}`);
}

check("Built HTML references the external Vite bootstrap chunk", /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']\.\/assets\/[^"']+\.js["'])[^>]*>/i.test(html));
check("Built HTML contains a relative stylesheet asset", /<link\b(?=[^>]*\brel=["']stylesheet["'])(?=[^>]*\bhref=["']\.\/assets\/[^"']+\.css["'])[^>]*>/i.test(html));

const references = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)]
  .map((match) => match[1])
  .filter((value) => value.startsWith("./"));

for (const reference of references) {
  const clean = decodeURIComponent(reference.split(/[?#]/, 1)[0]).replace(/^\.\//, "");
  check(`Built HTML asset exists: ${clean}`, existsInDist(reference));
}

check("PWA manifest is supplied from Vite public directory", Boolean(publicManifestText));
check("Built manifest has relative launch URL", manifest?.start_url === "./");
check("Built manifest has relative scope", manifest?.scope === "./");
check("Built manifest icons are relative", manifest?.icons?.length > 0 && manifest.icons.every((icon) => icon.src.startsWith("./")));
for (const icon of manifest?.icons ?? []) {
  check(`Built PWA icon exists: ${icon.src}`, existsInDist(icon.src));
}

check("Canonical service worker is copied to dist root", worker.includes("const CACHE_NAME") && !worker.includes('importScripts("./public/sw.js")'));
check("Built service worker discovers hashed HTML assets", worker.includes("html.matchAll") && worker.includes("new URL(assetPath, indexUrl)"));
const workerAssetsBlock = worker.match(/const ASSETS\s*=\s*\[([\s\S]*?)\];/);
check("Built service worker has a static shell asset list", Boolean(workerAssetsBlock));
const workerAssets = workerAssetsBlock
  ? [...workerAssetsBlock[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1])
  : [];
for (const asset of workerAssets) {
  check(`Built service-worker asset exists: ${asset}`, existsInDist(asset));
}

let semanticManifest = null;
try {
  semanticManifest = JSON.parse(readDist("semantic_data/manifest.json"));
} catch (error) {
  failures.push(`dist/semantic_data/manifest.json is invalid JSON: ${error.message}`);
}
for (const item of semanticManifest?.files ?? []) {
  check(
    `Built semantic dictionary exists: ${item.name}`,
    existsInDist(`semantic_data/${item.name}`)
  );
}
check("All 100 semantic dictionaries were copied", semanticManifest?.files?.length === 100);

check("WASM asset is copied to Vite public root", existsInDist("simd.wasm"));
const assetsDirectory = path.join(distRoot, "assets");
const emittedJavaScript = fs.existsSync(assetsDirectory)
  ? fs.readdirSync(assetsDirectory).filter((file) => file.endsWith(".js"))
  : [];
const dataIngestorSource = fs.readFileSync(path.join(projectRoot, "src/DataIngestor.js"), "utf8");
const jszipVendorSource = fs.readFileSync(path.join(projectRoot, "vendor/jszip.min.js"), "utf8");
check("Vite emitted JavaScript chunks", emittedJavaScript.length > 0);
check("Vendored JSZip is connected to the client module graph", dataIngestorSource.includes('../vendor/jszip.min.js') && jszipVendorSource.includes("JSZip v3.10.1"));

const jsFiles = [];
function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile() && entry.name.endsWith(".js")) jsFiles.push(full);
  }
}
walk(distRoot);
const leakedSecretMarkers = [];
for (const file of jsFiles) {
  const source = fs.readFileSync(file, "utf8");
  if (/process\.env\.GEMINI_API_KEY|MY_GEMINI_API_KEY/.test(source)) {
    leakedSecretMarkers.push(path.relative(distRoot, file));
  }
}
check("No Gemini secret placeholder/injection marker appears in built JavaScript", leakedSecretMarkers.length === 0, `Potential client secret markers in: ${leakedSecretMarkers.join(", ")}`);

console.log("\nLogic Octopus — Vite dist deployment audit");
for (const item of checks) {
  console.log(`${item.passed ? "PASS" : "FAIL"}  ${item.label}`);
}
console.log(`\nChecks: ${checks.filter((item) => item.passed).length}/${checks.length} passed.`);
if (failures.length) {
  console.error("\nVite dist audit failures:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log("The Vite dist folder is structurally ready for GitHub Pages subpath hosting.");
}
