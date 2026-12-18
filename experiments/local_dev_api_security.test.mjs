import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  DEV_API_COOKIE,
  getServerBindHost,
  hasValidDevSession,
  isLoopbackAddress,
  isPathInsideRoot,
  isTrustedDevOrigin,
  resolveDevSourcePath,
} from "../src/security/LocalDevApiSecurity.js";

test("development binds to loopback by default while production hosting remains externally bindable", () => {
  assert.equal(getServerBindHost("development"), "127.0.0.1");
  assert.equal(getServerBindHost("test"), "127.0.0.1");
  assert.equal(getServerBindHost("production"), "0.0.0.0");
  assert.equal(getServerBindHost("development", "127.0.0.2"), "127.0.0.2");
});

test("development API accepts only exact same-origin loopback browser requests", () => {
  assert.equal(isTrustedDevOrigin("http://localhost:3000", "localhost:3000", 3000), true);
  assert.equal(isTrustedDevOrigin("http://127.0.0.1:3000", "127.0.0.1:3000", 3000), true);
  assert.equal(isTrustedDevOrigin("https://localhost:3000", "localhost:3000", 3000), false);
  assert.equal(isTrustedDevOrigin("http://localhost:3001", "localhost:3000", 3000), false);
  assert.equal(isTrustedDevOrigin("http://evil.example:3000", "evil.example:3000", 3000), false);
  assert.equal(isTrustedDevOrigin("http://localhost:3000", "127.0.0.1:3000", 3000), false);
  assert.equal(isTrustedDevOrigin(undefined, "localhost:3000", 3000), false);
});

test("development API session cookie comparison is constant-time and rejects missing or forged tokens", () => {
  const cookie = `${DEV_API_COOKIE}=0123456789abcdef`;
  assert.equal(hasValidDevSession(cookie, "0123456789abcdef"), true);
  assert.equal(hasValidDevSession(`other=x; ${cookie}`, "0123456789abcdef"), true);
  assert.equal(hasValidDevSession(`${DEV_API_COOKIE}=wrong`, "0123456789abcdef"), false);
  assert.equal(hasValidDevSession("", "0123456789abcdef"), false);
  assert.equal(hasValidDevSession(cookie, ""), false);
});

test("self-editing API path allowlist confines writes to normalized JS/TS files under src", () => {
  const root = path.resolve("/workspace/logic-octopus");
  assert.equal(resolveDevSourcePath(root, "src/agent/AgentCore.js"), path.join(root, "src/agent/AgentCore.js"));
  assert.equal(resolveDevSourcePath(root, "src/agent/RuntimeHealthMonitor.js"), path.join(root, "src/agent/RuntimeHealthMonitor.js"));

  for (const unsafe of [
    "../.env",
    "src/../../.env",
    "/tmp/escape.js",
    "server.ts",
    ".github/workflows/ci.yml",
    "src/.env",
    "src/data/semantic.json",
    "src/agent\\AgentCore.js",
    "src/./agent/AgentCore.js",
  ]) {
    assert.throws(() => resolveDevSourcePath(root, unsafe));
  }

  assert.equal(isPathInsideRoot(root, path.join(root, "src/agent/AgentCore.js")), true);
  assert.equal(isPathInsideRoot(root, "/tmp/outside.js"), false);
});

test("server wires the security guards into both source-edit endpoints", async () => {
  const { readFile } = await import("node:fs/promises");
  const server = await readFile(new URL("../server.ts", import.meta.url), "utf8");
  const client = await readFile(new URL("../src/tools/SelfModTools.js", import.meta.url), "utf8");

  assert.match(server, /getServerBindHost\(process\.env\.NODE_ENV, process\.env\.HOST\)/);
  assert.match(server, /isLoopbackAddress\(req\.socket\?\.remoteAddress\)/);
  assert.match(server, /isTrustedDevOrigin\(req\.headers\.origin, req\.headers\.host, PORT\)/);
  assert.match(server, /hasValidDevSession\(req\.headers\.cookie, DEV_SESSION_TOKEN\)/);
  assert.match(server, /HttpOnly; SameSite=Strict; Path=\//);
  assert.match(server, /resolveDevSourcePath\(PROJECT_ROOT, filePath\)/);
  assert.match(server, /await fs\.realpath\(candidatePath\)/);
  assert.match(server, /isPathInsideRoot\(sourceRootReal, realPath\)/);
  assert.match(server, /candidateStat\.isSymbolicLink\(\)/);
  assert.match(server, /server\.requestTimeout = 15_000/);
  assert.match(server, /req\.setTimeout\(10_000/);
  assert.match(server, /\^\[A-Za-z0-9_-\]\{32,\}\$/);
  assert.match(server, /stat\.nlink > 1/);
  assert.match(server, /MAX_API_BODY_BYTES = 1 \* 1024 \* 1024/);
  assert.match(server, /process\.env\.NODE_ENV === "production"/);
  assert.doesNotMatch(server, /x-dev-auth/);
  assert.doesNotMatch(server, /path\.join\(__dirname, filePath\)/);

  assert.match(client, /new URL\(\`\.\/api\/\$\{endpoint\}\`, document\.baseURI\)/);
  assert.match(client, /credentials:\s*"same-origin"/);
  assert.doesNotMatch(client, /DEV_SECRET|x-dev-auth/i);
});

test("loopback client validation rejects LAN and public addresses, including mapped IPv6", () => {
  for (const address of ["127.0.0.1", "127.0.0.2", "::1", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1"]) {
    assert.equal(isLoopbackAddress(address), true, address);
  }
  for (const address of ["192.168.1.10", "10.0.0.2", "172.16.0.1", "8.8.8.8", "::ffff:192.168.1.10", "::", undefined]) {
    assert.equal(isLoopbackAddress(address), false, String(address));
  }
});
