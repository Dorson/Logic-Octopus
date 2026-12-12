#!/usr/bin/env node
/**
 * Playwright Chromium A/B runner for ContextualMotivationField.
 *
 * Requirements: npm dependencies installed, Playwright installed, Chromium installed.
 * Run from the repository root:
 *   npm install --no-save --package-lock=false playwright@1.65.1
 *   npx playwright install chromium
 *   npm run test:motivation-field
 *
 * The runner starts an isolated Vite server and stores a machine-readable report.
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();
const viteCli = path.join(root, "node_modules/vite/bin/vite.js");
const harnessPath = "/experiments/contextual_motivation_field_harness.html";
const origin = process.env.CMF_AB_ORIGIN || "http://127.0.0.1:4186";
const reportPath = process.env.CMF_AB_REPORT ||
  path.join(root, "artifacts/contextual-motivation/contextual-motivation-browser-ab.json");
const startupTimeoutMs = Number(process.env.CMF_AB_STARTUP_TIMEOUT_MS) || 30000;
const browserTimeoutMs = Number(process.env.CMF_AB_BROWSER_TIMEOUT_MS) || 180000;

let server;
let browser;

try {
  server = spawn(process.execPath, [
    viteCli, "--host", "127.0.0.1", "--port", new URL(origin).port || "4186", "--strictPort",
  ], {
    cwd: root,
    stdio: "ignore",
    env: { ...process.env, NODE_ENV: "development" },
  });

  let ready = false;
  const startupDeadline = Date.now() + startupTimeoutMs;
  while (Date.now() < startupDeadline) {
    if (server.exitCode !== null) {
      throw new Error("Vite exited before becoming ready (code " + server.exitCode + ").");
    }
    try {
      const response = await fetch(origin + harnessPath);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {}
    await delay(250);
  }
  if (!ready) throw new Error("Vite did not become ready at " + origin);

  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(30000);
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.goto(origin + harnessPath, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });
  await page.waitForFunction(
    () => Boolean(document.body?.dataset?.report),
    null,
    { timeout: browserTimeoutMs },
  );

  const encoded = await page.locator("body").getAttribute("data-report");
  if (!encoded) throw new Error("Browser did not emit a machine-readable report.");
  const report = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  report.runner = "Playwright Chromium";
  report.pageErrors = pageErrors;
  report.consoleErrors = consoleErrors;
  report.generatedAt = new Date().toISOString();

  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ ...report, reportPath }, null, 2));

  if (report.status !== "PASS" || pageErrors.length > 0) process.exitCode = 1;
  await page.close();
} catch (error) {
  const failure = {
    status: "FAIL",
    runner: "Playwright Chromium",
    generatedAt: new Date().toISOString(),
    error: error?.stack || String(error),
  };
  console.error("[contextual-motivation-browser-ab] FAIL:", failure.error);
  try {
    await mkdir(path.dirname(reportPath), { recursive: true });
    await writeFile(reportPath, JSON.stringify(failure, null, 2) + "\n");
  } catch (reportError) {
    console.error("[contextual-motivation-browser-ab] could not write report:", reportError);
  }
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
  }
}
