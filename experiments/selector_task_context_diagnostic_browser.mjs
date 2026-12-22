#!/usr/bin/env node
import { chromium } from "playwright";
import { createServer } from "vite";
import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const timeout = Number(process.env.SELECTOR_TASK_CONTEXT_TIMEOUT_MS || 60_000);
const reportPath = path.join(root, "artifacts/selector-task-context/selector-task-context-diagnostic.json");
const vite = await createServer({
  configFile: path.join(root, "vite.config.ts"),
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, strictPort: false }
});

let browser;
let report;
const pageErrors = [];
const consoleErrors = [];

try {
  await vite.listen();
  const address = vite.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Vite did not expose a TCP address.");
  }

  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.on("pageerror", error => pageErrors.push(error?.stack || error?.message || String(error)));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  const url = "http://127.0.0.1:" + address.port + "/experiments/selector_task_context_diagnostic.html";
  const response = await page.goto(url, { waitUntil: "commit", timeout });
  if (!response?.ok()) {
    throw new Error("Diagnostic harness HTTP response was " + (response?.status() ?? "missing"));
  }
  await page.waitForFunction(
    () => Boolean(document.body?.dataset?.report),
    null,
    { timeout }
  );
  report = await page.evaluate(() =>
    JSON.parse(decodeURIComponent(escape(atob(document.body.dataset.report))))
  );
} catch (error) {
  report = {
    status: "FAIL",
    failures: [{ name: "browser runner", message: error?.stack || error?.message || String(error) }]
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
  generatedAt: report?.generatedAt || new Date().toISOString(),
  reportPath
};

await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
