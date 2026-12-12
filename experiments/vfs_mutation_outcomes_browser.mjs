#!/usr/bin/env node
/** Real Chromium regression for VFS mutation handling through ToolForge. */
import { chromium } from "playwright";
import { createServer } from "vite";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

const ROOT = process.cwd();
const HTML_PATH = path.join(ROOT, "experiments/vfs_mutation_outcomes_browser.html");
const REPORT_PATH = path.join(ROOT, "artifacts/vfs-mutation-outcomes/vfs-mutation-outcomes-browser.json");
const TIMEOUT_MS = Number(process.env.VFS_MUTATION_BROWSER_TIMEOUT_MS || 60_000);

function gitBlobSha(bytes) {
  return createHash("sha1")
    .update(Buffer.from("blob " + bytes.length + "\0"))
    .update(bytes)
    .digest("hex");
}

const htmlBytes = await fs.readFile(HTML_PATH);
const vite = await createServer({
  configFile: path.join(ROOT, "vite.config.ts"),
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
  if (!address || typeof address === "string") throw new Error("Vite did not expose a TCP address");
  const url = "http://127.0.0.1:" + address.port + "/experiments/vfs_mutation_outcomes_browser.html";
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  const page = await browser.newPage();
  page.on("pageerror", error => pageErrors.push(error?.stack || error?.message || String(error)));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  const response = await page.goto(url, { waitUntil: "load", timeout: TIMEOUT_MS });
  if (!response?.ok()) throw new Error("Browser harness returned HTTP " + (response?.status() ?? "no response"));
  await page.waitForFunction(() => Boolean(document.body?.dataset?.report), { timeout: TIMEOUT_MS });
  report = await page.evaluate(() => JSON.parse(atob(document.body.dataset.report)));
  await page.close();
} catch (error) {
  report = {
    status: "FAIL",
    testType: "real Chromium VFS mutation regression",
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
  status: report?.status === "PASS" && pageErrors.length === 0 && consoleErrors.length === 0 ? "PASS" : "FAIL",
  harnessGitBlobSha: gitBlobSha(htmlBytes),
  generatedAt: report?.generatedAt || new Date().toISOString(),
  reportPath: REPORT_PATH
};
await fs.mkdir(path.dirname(REPORT_PATH), { recursive: true });
await fs.writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
