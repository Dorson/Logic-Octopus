import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

async function getFreePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : null;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  assert.ok(Number.isInteger(port));
  return port;
}

async function startLocalServer(nodeEnv) {
  const port = await getFreePort();
  const secret = "local-test-session-secret-0123456789abcdef";
  const logs = [];
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "server.ts"],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: nodeEnv,
        PORT: String(port),
        HOST: "127.0.0.1",
        DEV_SECRET: secret,
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  child.stdout.on("data", (chunk) => logs.push(chunk.toString()));
  child.stderr.on("data", (chunk) => logs.push(chunk.toString()));

  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await Promise.race([exited, delay(5_000)]);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  };

  const baseUrl = `http://127.0.0.1:${port}`;
  const startedAt = Date.now();
  while (Date.now() - startedAt < 25_000) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Development server exited early. Logs:\n${logs.join("")}`);
    }
    try {
      const response = await fetch(baseUrl + "/");
      if (response.status < 500) return { child, baseUrl, port, secret, logs, stop, response };
    } catch {}
    await delay(200);
  }

  await stop();
  throw new Error(`Development server did not become ready. Logs:\n${logs.join("")}`);
}

async function postPatch(baseUrl, port, {
  origin = `http://127.0.0.1:${port}`,
  cookie,
  filePath = "src/agent/RuntimeHealthMonitor.js",
  contentType = "application/json",
} = {}) {
  return fetch(baseUrl + "/api/patch_code", {
    method: "POST",
    headers: {
      Origin: origin,
      Host: `127.0.0.1:${port}`,
      ...(cookie ? { Cookie: cookie } : {}),
      "Content-Type": contentType,
    },
    body: JSON.stringify({
      filePath,
      search: "__LOCAL_DEV_API_SECURITY_TEST_TEXT_THAT_DOES_NOT_EXIST__",
      replace: "not-used",
    }),
  });
}

test("actual development server enforces its local origin, HttpOnly cookie and source path boundary", async (t) => {
  const server = await startLocalServer("development");
  t.after(server.stop);

  assert.equal(server.response.status, 200);
  const setCookie = server.response.headers.get("set-cookie") || "";
  assert.match(setCookie, /logic_octopus_dev_session=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const cookie = setCookie.split(";")[0];

  const noCookie = await postPatch(server.baseUrl, server.port, { cookie: null });
  assert.equal(noCookie.status, 401);

  const untrustedOrigin = await postPatch(server.baseUrl, server.port, {
    cookie,
    origin: "http://attacker.example",
  });
  assert.equal(untrustedOrigin.status, 403);

  const traversal = await postPatch(server.baseUrl, server.port, {
    cookie,
    filePath: "src/../../.env",
  });
  assert.equal(traversal.status, 403);

  const wrongContentType = await postPatch(server.baseUrl, server.port, {
    cookie,
    contentType: "text/plain",
  });
  assert.equal(wrongContentType.status, 415);

  // The valid request passes origin/session checks, but the intentionally
  // absent search phrase prevents any file mutation.
  const allowedNoMatch = await postPatch(server.baseUrl, server.port, { cookie });
  assert.equal(allowedNoMatch.status, 404);
  const responseBody = await allowedNoMatch.json();
  assert.match(responseBody.error, /Search text not found/);
});

test("actual production server rejects every self-editing API call", async (t) => {
  const server = await startLocalServer("production");
  t.after(server.stop);

  const response = await postPatch(server.baseUrl, server.port, {
    cookie: null,
  });
  assert.equal(response.status, 403);
  const body = await response.json();
  assert.match(body.error, /disabled in production/i);
});
