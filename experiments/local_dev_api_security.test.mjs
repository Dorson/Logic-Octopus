import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  DEV_API_COOKIE,
  getServerBindHost,
  hasValidDevSession,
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
