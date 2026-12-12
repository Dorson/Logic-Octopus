#!/usr/bin/env node
/**
 * Local Chromium A/B runner for ContextualMotivationField.
 *
 * Requirements: npm install (Vite is a project dependency) and Chromium.
 * Run from the repository root:
 *   CHROMIUM_BIN=/usr/bin/chromium node experiments/contextual_motivation_field_browser_ab.mjs
 *
 * No GitHub Actions runner or remote service is required.
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();
const viteCli = path.join(root, "node_modules/vite/bin/vite.js");
const harnessPath = "/experiments/contextual_motivation_field_harness.html";
const origin = "http://127.0.0.1:4186";
const chromium = process.env.CHROMIUM_BIN || process.env.CHROME_BIN || "chromium";

let server;
try {
  server = spawn(process.execPath, [
    viteCli, "--host", "127.0.0.1", "--port", "4186", "--strictPort",
  ], {
    cwd: root,
    stdio: "ignore",
    env: { ...process.env, NODE_ENV: "development" },
  });

  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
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

  const run = spawnSync(chromium, [
    "--headless",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--virtual-time-budget=30000",
    "--dump-dom",
    origin + harnessPath,
  ], {
    cwd: root,
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 20 * 1024 * 1024,
  });

  if (run.error) throw run.error;
  if (run.status !== 0) {
    throw new Error("Chromium exited with status " + run.status + ": " + (run.stderr || "").slice(-4000));
  }

  const html = run.stdout || "";
  const encoded = html.match(/data-report="([A-Za-z0-9+/=]+)"/);
  if (!encoded) {
    throw new Error("Browser did not emit a machine-readable report. Browser output: " + html.slice(-6000));
  }

  const report = JSON.parse(Buffer.from(encoded[1], "base64").toString("utf8"));
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== "PASS") process.exitCode = 1;
} catch (error) {
  console.error("[contextual-motivation-browser-ab] FAIL:", error?.stack || error);
  process.exitCode = 1;
} finally {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
  }
}
