#!/usr/bin/env node
/**
 * Real Chromium regression runner for ConsequenceLedger.
 * Requires Playwright + its Chromium install (see the dedicated GitHub Action).
 */
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = process.cwd();
const MODULE_PATH = path.join(ROOT, "src/cognition/ConsequenceLedger.js");
const HTML_PATH = path.join(ROOT, "experiments/consequence_ledger_browser.html");
const REPORT_PATH = path.join(ROOT, "artifacts/consequence-ledger/consequence-ledger-browser.json");
const TIMEOUT_MS = Number(process.env.CONSEQUENCE_BROWSER_TIMEOUT_MS || 45_000);

function gitBlobSha(bytes) {
  return createHash("sha1").update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest("hex");
}

const [moduleBytes, htmlBytes, runnerBytes] = await Promise.all([
  readFile(MODULE_PATH),
  readFile(HTML_PATH),
  readFile(fileURLToPath(import.meta.url)),
]);
const routes = new Map([
  ["/experiments/consequence_ledger_browser.html", { body: htmlBytes, type: "text/html; charset=utf-8" }],
  ["/src/cognition/ConsequenceLedger.js", { body: moduleBytes, type: "text/javascript; charset=utf-8" }],
]);
const server = createServer((request, response) => {
  const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
  const route = routes.get(pathname);
  if (!route) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("not found");
    return;
  }
  response.writeHead(200, {
    "content-type": route.type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(route.body);
});

let browser;
let report;
const pageErrors = [];
const consoleErrors = [];
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/experiments/consequence_ledger_browser.html`;
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage();
  page.on("pageerror", (error) => pageErrors.push(error?.stack || error?.message || String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  const response = await page.goto(url, { waitUntil: "load", timeout: TIMEOUT_MS });
  if (!response?.ok()) throw new Error(`Browser harness returned HTTP ${response?.status() ?? "no response"}`);
  await page.waitForFunction(() => Boolean(document.body?.dataset?.report), { timeout: TIMEOUT_MS });
  report = await page.evaluate(() => JSON.parse(atob(document.body.dataset.report)));
  await page.close();
} catch (error) {
  report = {
    status: "FAIL",
    testType: "real Chromium browser regression",
    failures: [{ name: "browser runner", message: error?.stack || error?.message || String(error) }],
  };
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
}

report = {
  ...report,
  pageErrors,
  consoleErrors,
  status: report?.status === "PASS" && pageErrors.length === 0 && consoleErrors.length === 0 ? "PASS" : "FAIL",
  moduleGitBlobSha: gitBlobSha(moduleBytes),
  harnessGitBlobSha: gitBlobSha(htmlBytes),
  runnerGitBlobSha: gitBlobSha(runnerBytes),
  generatedAt: report?.generatedAt || new Date().toISOString(),
  reportPath: REPORT_PATH,
};
await mkdir(path.dirname(REPORT_PATH), { recursive: true });
await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
