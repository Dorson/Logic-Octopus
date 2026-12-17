#!/usr/bin/env node
/**
 * Static GitHub Pages deployment contract audit.
 *
 * Run with: npm run audit:pages
 * Uses only Node.js built-ins; does not require GitHub Actions or a browser.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
const checks = [];

function read(relativePath) {
  const fullPath = path.join(root, relativePath);
  if (!fs.existsSync(fullPath)) {
    failures.push(`Missing required file: ${relativePath}`);
    return "";
  }
  return fs.readFileSync(fullPath, "utf8");
}

function check(label, condition, detail = "") {
  checks.push({ label, passed: Boolean(condition) });
  if (!condition) failures.push(detail || label);
}

const index = read("index.html");
const sw = read("public/sw.js");
const swEntry = read("sw.js");
const bootstrap = read("src/bootstrap.js");
const manifestText = read("manifest.json");
const vite = read("vite.config.ts");
const semanticLoader = read("src/agent/SemanticDataLoader.js");
const dataIngestor = read("src/DataIngestor.js");
const selfMod = read("src/tools/SelfModTools.js");
const swarm = read("src/swarm.js");
const jszip = read("vendor/jszip.min.js");
const jszipLicense = read("vendor/JSZip-LICENSE.markdown");
const structs = read("src/core/structs.js");
const vfsIdb = read("src/vfs_idb.js");

let manifest = null;
let semanticManifest = null;
try {
  manifest = JSON.parse(manifestText);
} catch (error) {
  failures.push(`manifest.json is invalid JSON: ${error.message}`);
}
try {
  semanticManifest = JSON.parse(read("public/semantic_data/manifest.json"));
} catch (error) {
  failures.push(`public/semantic_data/manifest.json is invalid JSON: ${error.message}`);
}

// The current live Pages site is a source-branch deployment under /<repo>/.
check("PWA start URL is relative", manifest?.start_url === "./");
check("PWA scope is relative", manifest?.scope === "./");
check("PWA icon paths are relative", manifest?.icons?.length > 0 && manifest.icons.every((icon) => icon.src.startsWith("./")));
check("Source and Vite public PWA manifests are identical", read("public/manifest.json") === manifestText);
for (const icon of manifest?.icons ?? []) {
  const relative = icon.src.replace(/^\.\//, "");
  check(`PWA icon exists: ${relative}`, fs.existsSync(path.join(root, relative)));
}

// Verify all files that service-worker installation precaches.
const assetsBlock = sw.match(/const ASSETS\s*=\s*\[([\s\S]*?)\];/);
check("Source-branch service worker delegates to canonical public worker", swEntry.includes('importScripts("./public/sw.js")'));
check("Vite public directory contains canonical service worker", fs.existsSync(path.join(root, "public/sw.js")));
check("HTML uses an external Vite module entry", index.includes('src="./src/bootstrap.js"'));
check("Vite bootstrap registers the service worker before loading main", bootstrap.indexOf('navigator.serviceWorker.register(new URL("./sw.js", document.baseURI).href)') < bootstrap.indexOf('await import("./main.js")'));
check("Service worker discovers source and Vite HTML assets dynamically", sw.includes("html.matchAll") && sw.includes("new URL(assetPath, indexUrl)"));
check("Service worker declares an asset list", Boolean(assetsBlock));
const precacheAssets = assetsBlock
  ? [...assetsBlock[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1])
  : [];
for (const asset of precacheAssets) {
  check(
    `Service-worker asset exists: ${asset}`,
    asset.startsWith("./") && fs.existsSync(path.join(root, asset.slice(2))),
    `Invalid/missing service-worker asset path: ${asset}`
  );
}
check(
  "Service-worker paths do not escape the repository subpath",
  !/^\s*["']\/(?!\/)/m.test(sw),
  "Service worker contains origin-root absolute asset paths."
);
check("Service worker only intercepts its own scope", sw.includes("requestUrl.href.startsWith(scopeUrl.href)"));
check("Service worker only falls back for navigations", sw.includes("request.mode === 'navigate'"));
check(
  "Service worker matches cache-busted and Vary-marked app assets offline",
  /cache\.match\(request,\s*\{\s*ignoreSearch:\s*true,\s*ignoreVary:\s*true,\s*\}\)/.test(sw),
);
check("Service worker revalidates executable assets online", sw.includes("const networkFirst") && sw.includes('"script"') && sw.includes("if (cached && !networkFirst) return cached") && sw.includes('fetch(request, networkFirst ? { cache: "no-cache" } : {})'));
check("Service worker returns cached executable assets offline", sw.includes("if (cached) return cached;"));
check("Service worker removes old cache-busted query variants", sw.includes("cache.delete(request, { ignoreSearch: true })"));
check("Bootstrap bypasses HTTP cache for service-worker update checks", bootstrap.includes('updateViaCache: "none"'));
check("Service worker preserves other applications' caches", sw.includes("key.startsWith('logic-octopus-')"));
check("Cache write failure does not break online responses", sw.includes("Keep the online response usable"));

// Semantic files are stored under public/ in a source-branch deployment, but Vite
// copies public/ contents to the site root for a compiled deployment.
check("Semantic loader supports source-branch Pages", semanticLoader.includes("public/semantic_data/manifest.json"));
check("Semantic loader supports Vite publicDir output", semanticLoader.includes('new URL("semantic_data/manifest.json", document.baseURI)'));
check("Semantic loader does not try origin-root dictionary URLs", !semanticLoader.includes('"/semantic_data/'));
check("Semantic dictionary manifest is valid and non-empty", Array.isArray(semanticManifest?.files) && semanticManifest.files.length > 0);
for (const item of semanticManifest?.files ?? []) {
  check(
    `Semantic dictionary exists: ${item.name}`,
    fs.existsSync(path.join(root, "public", "semantic_data", item.name))
  );
}

// JSZip is local and licensed. PeerJS is intentionally the one allowed CDN runtime.
check("JSZip is vendored locally", jszip.includes("JSZip v3.10.1"));
check("Vendored JSZip license is included", jszipLicense.includes("The MIT License"));
check("Data ingestion imports local JSZip", dataIngestor.includes('../vendor/jszip.min.js'));
check("Index no longer loads JSZip from a CDN", !/cdnjs\.cloudflare\.com.*jszip/i.test(index));
check("PeerJS CDN is pinned to the lockfile version", index.includes("peerjs@1.5.5"));
check("PeerJS loads asynchronously", /script\.async\s*=\s*true/.test(index));
check("PeerJS loader degrades without blocking local cognition", swarm.includes("local cognitive engine continues without Hive Swarm networking"));

// Source-editing routes are backend-only; Pages is static and must explain this limitation.
check("Self-editing API uses app-relative URL", selfMod.includes('new URL(`./api/${endpoint}`, document.baseURI)'));
check("Self-editing API explains static Pages limitation", selfMod.includes("unavailable on static GitHub Pages"));

// Never compile a secret into a public browser bundle.
check("Vite does not inject GEMINI_API_KEY", !vite.includes("process.env.GEMINI_API_KEY"));
check("Vite build base is relative", /base:\s*['"]\.\/['"]/.test(vite));
check("Vite config derives project root from import.meta.url", vite.includes("fileURLToPath(import.meta.url)") && !vite.includes("__dirname"));
check("WASM loader tries the source-branch and Vite public paths", structs.includes('new URL("public/simd.wasm", document.baseURI)') && structs.includes('new URL("simd.wasm", document.baseURI)'));
check("WASM loader requires callable exports before enabling acceleration", structs.includes("hasCallableExport") && structs.includes("native JS/SWAR remains active"));
check("Empty WASM placeholder stops fallback probing instead of causing a second 404", structs.includes("WASM module at") && structs.includes("return false;") && structs.includes("Do not fetch a second, known-missing deployment path."));
check("VFS IndexedDB initialization has a bounded timeout", vfsIdb.includes("VFS IndexedDB open timed out") && vfsIdb.includes("}, 5000)"));
check("VFS IndexedDB blocked-open path falls back instead of hanging", vfsIdb.includes("request.onblocked") && vfsIdb.includes("using the in-memory fallback"));
check("VFS IndexedDB closes late connections after fallback", vfsIdb.includes("Close the late connection"));

// Register the service worker before loading the ESM graph, so successful module
// requests are intercepted and cached during the first online app load.
check("Bootstrap waits for service-worker control", bootstrap.includes("navigator.serviceWorker.controller"));

check("Bootstrap awaits are enclosed by a normal async function", bootstrap.includes("async function bootstrap() {") && bootstrap.includes("bootstrap().catch("));
check("Application has an explicit post-load initializer", bootstrap.includes("main.initializeLogicOctopus()") && read("src/main.js").includes("export async function initializeLogicOctopus()"));
check("Main module does not register a second service worker", !read("src/main.js").includes('navigator.serviceWorker.register("./sw.js")'));

// Recursively verify every relative static/dynamic ESM import reachable from main.js.
const visited = new Set();
const missingImports = [];
const importPatterns = [
  {
    // Match actual static ESM declarations, not the word "import" inside a
    // template literal or comment. Named import braces may span lines.
    expression: /^[\t ]*import[\t ]+(?:[\w$]+[\t ]*,[\t ]*)?(?:\*[\t ]+as[\t ]+[\w$]+|\{[^}]*\})[\t \r\n]+from[\t \r\n]*["']([^"']+)["'][\t ]*;?/gm,
    isStatic: true
  },
  {
    expression: /^[\t ]*import[\t ]+[\w$]+[\t ]+from[\t ]*["']([^"']+)["'][\t ]*;?/gm,
    isStatic: true
  },
  {
    expression: /^[\t ]*import[\t ]*["']([^"']+)["'][\t ]*;?/gm,
    isStatic: true
  },
  {
    expression: /^[\t ]*export[\t ]+(?:\{[^}]*\}|\*[\t ]*(?:as[\t ]+[\w$]+)?)[\t \r\n]+from[\t \r\n]*["']([^"']+)["'][\t ]*;?/gm,
    isStatic: true
  },
  {
    expression: /\bimport\(\s*["']([^"']+)["']\s*\)/g,
    isStatic: false
  }
];
const unexpectedStaticPackages = new Set();
const dynamicPackages = new Set();
const unsafeProcessEnvFiles = [];
const unguardedViteEnvFiles = [];

function resolveModule(fromFile, specifier) {
  const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  const options = path.posix.extname(candidate)
    ? [candidate]
    : [candidate + ".js", path.posix.join(candidate, "index.js")];
  return options.find((option) => fs.existsSync(path.join(root, option))) ?? options[0];
}

function walkModule(relativePath) {
  const normalized = path.posix.normalize(relativePath);
  if (visited.has(normalized)) return;
  visited.add(normalized);
  const absolutePath = path.join(root, normalized);
  if (!fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) {
    missingImports.push(normalized);
    return;
  }
  const source = fs.readFileSync(absolutePath, "utf8");
  if (
    /\bprocess\.env\b/.test(source) &&
    !/typeof\s+process\s*!==?\s*["']undefined["']/.test(source)
  ) {
    unsafeProcessEnvFiles.push(normalized);
  }
  if (/\bimport\.meta\.env\b/.test(source) && !/typeof\s+import\.meta\.env\s*!==?\s*["']undefined["']/.test(source)) {
    unguardedViteEnvFiles.push(normalized);
  }
  for (const pattern of importPatterns) {
    pattern.expression.lastIndex = 0;
    for (const match of source.matchAll(pattern.expression)) {
      const specifier = match[1];
      if (specifier.startsWith(".")) {
        walkModule(resolveModule(normalized, specifier));
      } else if (pattern.isStatic) {
        unexpectedStaticPackages.add(specifier);
      } else {
        dynamicPackages.add(specifier);
      }
    }
  }
}

walkModule("src/bootstrap.js");
walkModule("src/main.js");
check("Bootstrap and app ESM import graphs have no missing files", missingImports.length === 0, `Missing ESM imports: ${missingImports.join(", ")}`);
check("No unresolved bare package imports in static ESM", unexpectedStaticPackages.size === 0, `Static bare imports cannot run from raw Pages: ${[...unexpectedStaticPackages].join(", ")}`);
check("No unguarded Node process.env lookups in browser module graph", unsafeProcessEnvFiles.length === 0, `Unguarded process.env references in browser modules: ${unsafeProcessEnvFiles.join(", ")}`);
check("Vite import.meta.env access is guarded for native Pages modules", unguardedViteEnvFiles.length === 0, `Ungarded import.meta.env references: ${unguardedViteEnvFiles.join(", ")}`);
check("Bare dynamic imports are limited to PeerJS, JSZip, and Node-only fs/path", [...dynamicPackages].every((name) => ["peerjs", "jszip", "fs", "path"].includes(name)), `Unexpected dynamic bare imports: ${[...dynamicPackages].join(", ")}`);
check("ESM dependency graph was traversed", visited.size > 50, `Only ${visited.size} source modules were reached; expected a non-trivial app graph.`);

console.log("\nLogic Octopus — GitHub Pages static deployment audit");
for (const item of checks) {
  console.log(`${item.passed ? "PASS" : "FAIL"}  ${item.label}`);
}
console.log(`\nChecks: ${checks.filter((item) => item.passed).length}/${checks.length} passed; source modules traversed: ${visited.size}.`);

if (failures.length) {
  console.error("\nDeployment audit failures:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log("All static GitHub Pages contract checks passed.");
}
