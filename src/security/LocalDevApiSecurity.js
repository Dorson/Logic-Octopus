import path from "node:path";
import { timingSafeEqual } from "node:crypto";

export const DEV_API_COOKIE = "logic_octopus_dev_session";
const ALLOWED_SOURCE_EXTENSIONS = new Set([".js", ".ts"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function getServerBindHost(nodeEnv, configuredHost) {
  if (typeof configuredHost === "string" && configuredHost.trim()) {
    return configuredHost.trim();
  }
  return nodeEnv === "production" ? "0.0.0.0" : "127.0.0.1";
}

export function isTrustedDevOrigin(origin, requestHost, port) {
  if (typeof origin !== "string" || typeof requestHost !== "string") return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "http:" &&
      LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) &&
      parsed.port === String(port) &&
      parsed.host.toLowerCase() === requestHost.trim().toLowerCase();
  } catch {
    return false;
  }
}

export function hasValidDevSession(cookieHeader, expectedToken) {
  if (typeof cookieHeader !== "string" ||
      typeof expectedToken !== "string" ||
      !expectedToken) return false;

  const prefix = `${DEV_API_COOKIE}=`;
  const item = cookieHeader.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (!item) return false;

  const supplied = Buffer.from(item.slice(prefix.length));
  const expected = Buffer.from(expectedToken);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function isPathInsideRoot(projectRoot, candidatePath) {
  const root = path.resolve(projectRoot);
  const candidate = path.resolve(candidatePath);
  const relative = path.relative(root, candidate);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

export function resolveDevSourcePath(projectRoot, filePath) {
  if (typeof filePath !== "string" || !filePath ||
      filePath.includes("\\") || filePath.includes("\0") ||
      filePath.startsWith("/") || path.isAbsolute(filePath)) {
    const error = new Error("Invalid source file path.");
    error.statusCode = 400;
    throw error;
  }

  const segments = filePath.split("/");
  if (segments.length < 2 || segments[0] !== "src" ||
      segments.some((segment) => !segment || segment === "." || segment === "..")) {
    const error = new Error("Only normalized files under src/ may be modified.");
    error.statusCode = 403;
    throw error;
  }

  const extension = path.extname(filePath).toLowerCase();
  if (!ALLOWED_SOURCE_EXTENSIONS.has(extension)) {
    const error = new Error("Only JavaScript and TypeScript source files may be modified.");
    error.statusCode = 403;
    throw error;
  }

  const resolved = path.resolve(projectRoot, ...segments);
  if (!isPathInsideRoot(projectRoot, resolved)) {
    const error = new Error("Access denied: source path escapes the project directory.");
    error.statusCode = 403;
    throw error;
  }
  return resolved;
}

export function isLoopbackAddress(address) {
  if (typeof address !== "string") return false;
  const normalized = address.toLowerCase();
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true;

  // Node may report IPv4 clients as IPv4-mapped IPv6 addresses.
  const ipv4 = normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
  const octets = ipv4.split(".");
  if (octets.length !== 4 || octets.some(part => !/^\d{1,3}$/.test(part))) return false;
  const values = octets.map(Number);
  return values.every(value => value >= 0 && value <= 255) && values[0] === 127;
}
