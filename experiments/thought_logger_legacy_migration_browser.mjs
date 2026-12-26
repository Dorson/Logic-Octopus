#!/usr/bin/env node
import { chromium } from "playwright";
import { createServer } from "vite";
import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const htmlPath = path.join(root, "experiments/thought_logger_legacy_migration_browser.html");
const reportPath = process.env.LEGACY_MIGRATION_BROWSER_OUT ||
  "artifacts/legacy-thought-migration/browser-report.json";
const timeout = Number(process.env.LEGACY_MIGRATION_BROWSER_TIMEOUT_MS || 120_000);
const html = await fs.readFile(htmlPath);
const vite = await createServer({
  configFile: path.join(root, "vite.config.ts"),
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
let browser;
let report;
const pageErrors = [];
const consoleErrors = [];

try {
  await vite.listen();
  const address = vite.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Vite did not expose a TCP address");
  }
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("pageerror", error => pageErrors.push(error?.stack || error?.message || String(error)));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  const response = await page.goto(
    "http://127.0.0.1:" + address.port + "/experiments/thought_logger_legacy_migration_browser.html",
    { waitUntil: "load", timeout },
  );
  if (!response?.ok()) throw new Error("Browser harness returned HTTP " + (response?.status() ?? "none"));
  await page.waitForFunction(() => Boolean(document.body?.dataset?.report), { timeout });
  report = await page.evaluate(() => JSON.parse(atob(document.body.dataset.report)));
  await context.close();
} catch (error) {
  report = {
    status: "FAIL",
    failures: [{ name: "browser runner", message: error?.stack || error?.message || String(error) }],
  };
} finally {
  if (browser) await browser.close().catch(() => {});
  await vite.close().catch(() => {});
}

report = {
  ...report,
  pageErrors,
  consoleErrors,
  status: report?.status === "PASS" && pageErrors.length === 0 && consoleErrors.length === 0
    ? "PASS"
    : "FAIL",
  sourceCommit: process.env.GITHUB_SHA || null,
  generatedAt: report?.generatedAt || new Date().toISOString(),
  reportPath,
};
await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
