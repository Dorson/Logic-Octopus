#!/usr/bin/env node
/** Playwright Chromium runner for CognitionWorkerBridge lifecycle. */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createServer } from "vite";
import { chromium } from "playwright";

const ROOT = process.cwd();
const REPORT_PATH = path.join(ROOT, "artifacts/cognition-worker-bridge/cognition-worker-bridge-browser.json");
const TIMEOUT_MS = Number(process.env.COGNITION_BRIDGE_BROWSER_TIMEOUT_MS || 45_000);

let vite;
let browser;
let report;
const pageErrors = [];
const consoleErrors = [];

try {
  vite = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, "vite.config.ts"),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
  });
  await vite.listen();
  const address = vite.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("Vite did not provide a TCP listener.");
  const url = `http://127.0.0.1:${address.port}/experiments/cognition_worker_bridge_lifecycle_browser.html`;

  browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage();
  page.on("pageerror", error => pageErrors.push(error?.stack || error?.message || String(error)));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  const response = await page.goto(url, { waitUntil: "load", timeout: TIMEOUT_MS });
  if (!response?.ok()) throw new Error(`Browser harness returned HTTP ${response?.status() ?? "no response"}`);
  await page.waitForFunction(() => Boolean(document.body?.dataset?.report), { timeout: TIMEOUT_MS });
  report = await page.evaluate(() => JSON.parse(decodeURIComponent(escape(atob(document.body.dataset.report)))));
  await page.close();
} catch (error) {
  report = {
    status: "FAIL",
    testType: "real Chromium CognitionWorkerBridge integration",
    failures: [{ name: "browser runner", message: error?.stack || error?.message || String(error) }],
  };
} finally {
  if (browser) await browser.close().catch(() => {});
  if (vite) await vite.close().catch(() => {});
}

report = {
  ...report,
  pageErrors,
  consoleErrors,
  status: report?.status === "PASS" && pageErrors.length === 0 && consoleErrors.length === 0 ? "PASS" : "FAIL",
  generatedAt: report?.generatedAt || new Date().toISOString(),
  reportPath: REPORT_PATH,
  commitSha: process.env.GITHUB_SHA || null,
};
await mkdir(path.dirname(REPORT_PATH), { recursive: true });
await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
